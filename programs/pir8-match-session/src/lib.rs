//! PIR8 match sessions: sealed simultaneous orders inside a MagicBlock Private
//! Ephemeral Rollup (TEE).
//!
//! Adapted from the MagicBlock rock-paper-scissor example (Apache/MIT, magicblock-labs).
//! Pattern: each side's round orders are written plaintext into a per-owner
//! `SealedOrders` PDA delegated to the TEE Private ER, where an ephemeral
//! permission account (`is_private: true, members: [owner]`) makes the account
//! unreadable to anyone whose TEE auth token is not a member — including the
//! opponent and any observer. When both sides have sealed the same round,
//! `reveal_round` copies both order blobs into the session transcript and flips
//! all three permissions public in the same instruction, so neither side can
//! see the other's orders before committing their own and both reveals are
//! atomic. After the fifth round the whole session commits back to Solana
//! base layer as an inspectable match receipt.
//!
//! What this program deliberately does NOT do: resolve gameplay or keep score.
//! Resolution of the simultaneous orders (movement, broadsides, interception,
//! weather-priced settlement) is deterministic given the seeded map and both
//! order sets, and currently executes in the client. What the rollup protocol
//! guarantees is the part that needs a chain: orders are binding once sealed,
//! hidden until both sides commit, revealed simultaneously, and the transcript
//! is immutable once committed. Program logs never contain order data.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::access_control::instructions::{
    CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi,
};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, EphemeralPermission, Member, AUTHORITY_FLAG, TX_LOGS_FLAG,
};
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;

declare_id!("DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU");

pub const SESSION_SEED: &[u8] = b"session";
pub const ORDERS_SEED: &[u8] = b"orders";
pub const MAX_ROUNDS: u8 = 5;

#[ephemeral]
#[program]
pub mod pir8_match_session {

    use super::*;

    /// 1️⃣ Create a practice match session: the human player versus a rival
    /// signer (the deterministic "Reef" policy key). Creates the session PDA
    /// plus one `SealedOrders` PDA per side, and pre-funds each PDA with rent
    /// for its ephemeral permission (session: 2 members, orders: 1 member) so
    /// that after delegation each PDA pays its own permission rent on the ER
    /// and PDA-signs its CreateEphemeralPermission CPI. No value is escrowed:
    /// practice sessions carry no stake.
    pub fn create_session(ctx: Context<CreateSession>, session_id: u64, reef: Pubkey) -> Result<()> {
        // Rent for the session's ephemeral permission (2 members: player + reef)
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.player.to_account_info(),
                    to: ctx.accounts.session.to_account_info(),
                },
            ),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(2) as u32),
        )?;
        // Rent for each SealedOrders ephemeral permission (1 member each)
        for orders in [
            ctx.accounts.player_orders.to_account_info(),
            ctx.accounts.reef_orders.to_account_info(),
        ] {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer {
                        from: ctx.accounts.player.to_account_info(),
                        to: orders,
                    },
                ),
                ephemeral_rollups_sdk::ephemeral_accounts::rent(
                    EphemeralPermission::size_of(1) as u32,
                ),
            )?;
        }

        let session = &mut ctx.accounts.session;
        session.session_id = session_id;
        session.player = ctx.accounts.player.key();
        session.reef = reef;
        session.round = 1;
        session.phase = SessionPhase::Sealing;
        session.player_orders = None;
        session.reef_orders = None;
        session.transcript = [RoundRecord::default(); MAX_ROUNDS as usize];

        let player_orders = &mut ctx.accounts.player_orders;
        player_orders.session_id = session_id;
        player_orders.owner = session.player;
        player_orders.round = 0;
        player_orders.blob = None;

        let reef_orders = &mut ctx.accounts.reef_orders;
        reef_orders.session_id = session_id;
        reef_orders.owner = reef;
        reef_orders.round = 0;
        reef_orders.blob = None;

        msg!(
            "Session {} created: player {} vs reef {}",
            session_id,
            session.player,
            reef
        );
        Ok(())
    }

    /// 2️⃣ Seal this round's orders. Runs on the ER; the permission account on
    /// the writer's `SealedOrders` PDA keeps the blob unreadable to everyone
    /// else. `blob` is a client-encoded 32-byte payload: for PIR8 practice it
    /// packs the round number plus both ships' orders (action, target island,
    /// target ship). The program treats it as opaque — the protocol guarantees
    /// secrecy and simultaneity, not interpretation.
    pub fn seal_orders(ctx: Context<SealOrders>, _session_id: u64, blob: [u8; 32]) -> Result<()> {
        let orders = &mut ctx.accounts.orders;
        let session = &ctx.accounts.session;

        require!(session.phase == SessionPhase::Sealing, SessionError::NotSealingPhase);
        require!(orders.round < session.round, SessionError::AlreadySealed);

        orders.round = session.round;
        orders.blob = Some(blob);
        msg!(
            "Orders sealed for round {} by {}",
            session.round,
            orders.owner
        );
        Ok(())
    }

    /// 3️⃣ Reveal the round. Permissionless once BOTH sides have sealed the
    /// current round: copies both order blobs into the session transcript and
    /// flips the session + both order permissions public in one instruction,
    /// so the reveal is atomic and neither side can backrun the other.
    pub fn reveal_round(ctx: Context<RevealRound>) -> Result<()> {
        let session = &mut ctx.accounts.session;
        let player_orders = &ctx.accounts.player_orders;
        let reef_orders = &ctx.accounts.reef_orders;

        require!(session.phase == SessionPhase::Sealing, SessionError::NotSealingPhase);
        require!(
            player_orders.round == session.round && player_orders.blob.is_some(),
            SessionError::MissingOrders
        );
        require!(
            reef_orders.round == session.round && reef_orders.blob.is_some(),
            SessionError::MissingOrders
        );

        let round_idx = (session.round - 1) as usize;
        session.transcript[round_idx] = RoundRecord {
            player: player_orders.blob.unwrap(),
            reef: reef_orders.blob.unwrap(),
        };
        session.player_orders = player_orders.blob;
        session.reef_orders = reef_orders.blob;
        session.phase = SessionPhase::Revealed;

        msg!("Round {} revealed", session.round);

        // Flip all three permissions public: is_private=false with empty
        // members ⇒ anyone with a valid TEE auth token can read.
        let public_args = || EphemeralMembersArgs {
            is_private: false,
            members: vec![],
        };
        let permission_program = ctx.accounts.permission_program.to_account_info();
        let ephemeral_vault = ctx.accounts.ephemeral_vault.to_account_info();
        let magic_program = ctx.accounts.magic_program.to_account_info();

        UpdateEphemeralPermissionCpi {
            payer: session.to_account_info(),
            permissioned_account: session.to_account_info(),
            permission: ctx.accounts.permission_session.to_account_info(),
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: session.to_account_info(),
            authority_is_signer: false,
            args: public_args(),
        }
        .invoke_signed(&[&[
            SESSION_SEED,
            &session.session_id.to_le_bytes(),
            session.player.as_ref(),
            &[ctx.bumps.session],
        ]])?;

        let session_id_bytes = session.session_id.to_le_bytes();
        for (orders, permission, bump, owner) in [
            (
                player_orders.to_account_info(),
                ctx.accounts.permission_player_orders.to_account_info(),
                ctx.bumps.player_orders,
                player_orders.owner,
            ),
            (
                reef_orders.to_account_info(),
                ctx.accounts.permission_reef_orders.to_account_info(),
                ctx.bumps.reef_orders,
                reef_orders.owner,
            ),
        ] {
            UpdateEphemeralPermissionCpi {
                payer: orders.clone(),
                permissioned_account: orders.clone(),
                permission,
                vault: ephemeral_vault.clone(),
                magic_program: magic_program.clone(),
                permission_program: permission_program.clone(),
                authority: orders.clone(),
                authority_is_signer: false,
                args: public_args(),
            }
            .invoke_signed(&[&[ORDERS_SEED, &session_id_bytes, owner.as_ref(), &[bump]]])?;
        }

        session.exit(&crate::ID)?;
        Ok(())
    }

    /// 4️⃣ Advance after a reveal: either side clears both order PDAs and flips
    /// permissions back to private for the next round. After the final round's
    /// reveal the session moves to `Complete` instead, ready to finalize.
    pub fn next_round(ctx: Context<NextRound>) -> Result<()> {
        let session = &mut ctx.accounts.session;
        let player_orders = &mut ctx.accounts.player_orders;
        let reef_orders = &mut ctx.accounts.reef_orders;

        require!(session.phase == SessionPhase::Revealed, SessionError::NotRevealed);

        let payer = ctx.accounts.payer.key();
        require!(
            payer == session.player || payer == session.reef,
            SessionError::NotAParticipant
        );

        if session.round >= MAX_ROUNDS {
            session.phase = SessionPhase::Complete;
            msg!("Session {} complete — ready to finalize", session.session_id);
            return Ok(());
        }

        session.round += 1;
        session.phase = SessionPhase::Sealing;
        session.player_orders = None;
        session.reef_orders = None;
        player_orders.blob = None;
        reef_orders.blob = None;

        // Flip permissions back to private, mirroring the initial setup.
        let member = |pubkey: Pubkey| Member {
            flags: AUTHORITY_FLAG | TX_LOGS_FLAG,
            pubkey,
        };
        let private_args = |members: Vec<Member>| EphemeralMembersArgs {
            is_private: true,
            members,
        };
        let permission_program = ctx.accounts.permission_program.to_account_info();
        let ephemeral_vault = ctx.accounts.ephemeral_vault.to_account_info();
        let magic_program = ctx.accounts.magic_program.to_account_info();
        let session_id_bytes = session.session_id.to_le_bytes();

        UpdateEphemeralPermissionCpi {
            payer: session.to_account_info(),
            permissioned_account: session.to_account_info(),
            permission: ctx.accounts.permission_session.to_account_info(),
            vault: ephemeral_vault.clone(),
            magic_program: magic_program.clone(),
            permission_program: permission_program.clone(),
            authority: session.to_account_info(),
            authority_is_signer: false,
            args: private_args(vec![member(session.player), member(session.reef)]),
        }
        .invoke_signed(&[&[
            SESSION_SEED,
            &session_id_bytes,
            session.player.as_ref(),
            &[ctx.bumps.session],
        ]])?;

        for (orders, permission, bump, owner) in [
            (
                player_orders.to_account_info(),
                ctx.accounts.permission_player_orders.to_account_info(),
                ctx.bumps.player_orders,
                player_orders.owner,
            ),
            (
                reef_orders.to_account_info(),
                ctx.accounts.permission_reef_orders.to_account_info(),
                ctx.bumps.reef_orders,
                reef_orders.owner,
            ),
        ] {
            UpdateEphemeralPermissionCpi {
                payer: orders.clone(),
                permissioned_account: orders.clone(),
                permission,
                vault: ephemeral_vault.clone(),
                magic_program: magic_program.clone(),
                permission_program: permission_program.clone(),
                authority: orders.clone(),
                authority_is_signer: false,
                args: private_args(vec![member(owner)]),
            }
            .invoke_signed(&[&[ORDERS_SEED, &session_id_bytes, owner.as_ref(), &[bump]]])?;
        }

        msg!(
            "Session {} advanced to round {}",
            session.session_id,
            session.round
        );
        Ok(())
    }

    /// 5️⃣ Commit + undelegate the session and both order PDAs back to Solana
    /// base layer in a single magic-intent bundle. Only once complete: the
    /// committed session account is the match receipt — the full transcript of
    /// both sides' sealed orders across all five rounds.
    pub fn finalize_match(ctx: Context<FinalizeMatch>) -> Result<()> {
        require!(
            ctx.accounts.session.phase == SessionPhase::Complete,
            SessionError::MatchNotComplete
        );
        ctx.accounts.session.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[
            ctx.accounts.session.to_account_info(),
            ctx.accounts.player_orders.to_account_info(),
            ctx.accounts.reef_orders.to_account_info(),
        ])
        .build_and_invoke()?;
        Ok(())
    }

    /// Delegate a session account to the delegation program. The target
    /// validator is passed as an optional account so devnet TEE, mainnet TEE
    /// or a public ER are runtime-configurable.
    pub fn delegate_pda(ctx: Context<DelegatePda>, account_type: AccountType) -> Result<()> {
        let seed_data = derive_seeds_from_account_type(&account_type);
        let seeds_refs: Vec<&[u8]> = seed_data.iter().map(|s| s.as_slice()).collect();

        let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
        ctx.accounts.delegate_pda(
            &ctx.accounts.payer,
            &seeds_refs,
            DelegateConfig {
                validator,
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Create an ephemeral permission for a delegated account directly on the
    /// ER. The `permissioned_account` PDA is both payer and permissioned
    /// account — it covers its own rent from the lamports pre-funded at
    /// `create_session` time, and signs the CPI via its seeds derived from
    /// `account_type`. Idempotent. `members = Some(vec)` → private with that
    /// member list; `members = None` → public.
    pub fn init_permission(
        ctx: Context<PermissionContextSession>,
        account_type: AccountType,
        members: Option<Vec<Member>>,
    ) -> Result<()> {
        if ctx.accounts.permission.lamports() > 0 {
            msg!("Permission already exists, skipping creation");
            return Ok(());
        }

        let seed_data = derive_seeds_from_account_type(&account_type);
        let (_, bump) = Pubkey::find_program_address(
            &seed_data.iter().map(|s| s.as_slice()).collect::<Vec<_>>(),
            &crate::ID,
        );
        let mut seeds = seed_data.clone();
        seeds.push(vec![bump]);
        let seed_refs: Vec<&[u8]> = seeds.iter().map(|s| s.as_slice()).collect();

        let (is_private, member_list) = match members {
            Some(m) => (true, m),
            None => (false, vec![]),
        };

        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.permissioned_account.to_account_info(),
            permissioned_account: ctx.accounts.permissioned_account.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private,
                members: member_list,
            },
        }
        .invoke_signed(&[seed_refs.as_slice()])?;
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(session_id: u64, reef: Pubkey)]
pub struct CreateSession<'info> {
    #[account(
        init_if_needed,
        payer = player,
        space = 8 + MatchSession::LEN,
        seeds = [SESSION_SEED, &session_id.to_le_bytes(), player.key().as_ref()],
        bump
    )]
    pub session: Account<'info, MatchSession>,

    #[account(
        init_if_needed,
        payer = player,
        space = 8 + SealedOrders::LEN,
        seeds = [ORDERS_SEED, &session_id.to_le_bytes(), player.key().as_ref()],
        bump
    )]
    pub player_orders: Account<'info, SealedOrders>,

    #[account(
        init_if_needed,
        payer = player,
        space = 8 + SealedOrders::LEN,
        seeds = [ORDERS_SEED, &session_id.to_le_bytes(), reef.as_ref()],
        bump
    )]
    pub reef_orders: Account<'info, SealedOrders>,

    #[account(mut)]
    pub player: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(session_id: u64)]
pub struct SealOrders<'info> {
    #[account(
        seeds = [SESSION_SEED, &session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub session: Account<'info, MatchSession>,

    #[account(
        mut,
        seeds = [ORDERS_SEED, &session_id.to_le_bytes(), owner.key().as_ref()],
        bump,
        constraint = orders.owner == owner.key() @ SessionError::NotOwner
    )]
    pub orders: Account<'info, SealedOrders>,

    #[account(mut)]
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
pub struct RevealRound<'info> {
    #[account(
        mut,
        seeds = [SESSION_SEED, &session.session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub session: Account<'info, MatchSession>,

    #[account(
        mut,
        seeds = [ORDERS_SEED, &session.session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub player_orders: Account<'info, SealedOrders>,

    #[account(
        mut,
        seeds = [ORDERS_SEED, &session.session_id.to_le_bytes(), session.reef.as_ref()],
        bump
    )]
    pub reef_orders: Account<'info, SealedOrders>,

    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_session: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_player_orders: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_reef_orders: UncheckedAccount<'info>,
    /// Anyone can trigger the reveal once both sides sealed
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: PERMISSION PROGRAM
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct NextRound<'info> {
    #[account(
        mut,
        seeds = [SESSION_SEED, &session.session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub session: Account<'info, MatchSession>,

    #[account(
        mut,
        seeds = [ORDERS_SEED, &session.session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub player_orders: Account<'info, SealedOrders>,

    #[account(
        mut,
        seeds = [ORDERS_SEED, &session.session_id.to_le_bytes(), session.reef.as_ref()],
        bump
    )]
    pub reef_orders: Account<'info, SealedOrders>,

    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_session: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_player_orders: UncheckedAccount<'info>,
    /// CHECK: Checked by the permission program
    #[account(mut)]
    pub permission_reef_orders: UncheckedAccount<'info>,
    /// Must be one of the two participants (checked in the handler)
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: PERMISSION PROGRAM
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct FinalizeMatch<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [SESSION_SEED, &session.session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub session: Account<'info, MatchSession>,
    #[account(
        mut,
        seeds = [ORDERS_SEED, &session.session_id.to_le_bytes(), session.player.as_ref()],
        bump
    )]
    pub player_orders: Account<'info, SealedOrders>,
    #[account(
        mut,
        seeds = [ORDERS_SEED, &session.session_id.to_le_bytes(), session.reef.as_ref()],
        bump
    )]
    pub reef_orders: Account<'info, SealedOrders>,
}

/// Unified delegate PDA context
#[delegate]
#[derive(Accounts)]
pub struct DelegatePda<'info> {
    /// CHECK: The PDA to delegate
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
    pub payer: Signer<'info>,
    /// CHECK: Checked by the delegate program
    pub validator: Option<UncheckedAccount<'info>>,
}

/// Context for `init_permission` — runs on the ER.
#[derive(Accounts)]
pub struct PermissionContextSession<'info> {
    /// CHECK: The delegated PDA whose access is being gated; pays its own
    /// permission rent and signs the CPI via seeds derived from `account_type`.
    #[account(mut)]
    pub permissioned_account: UncheckedAccount<'info>,
    /// CHECK: verified by permission program
    #[account(mut)]
    pub permission: UncheckedAccount<'info>,
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: PERMISSION PROGRAM
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: verified by magic program
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: Magic Program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[account]
pub struct MatchSession {
    pub session_id: u64,
    pub player: Pubkey,
    pub reef: Pubkey,
    pub round: u8,
    pub phase: SessionPhase,
    /// The current round's revealed orders, mirrored for convenience.
    pub player_orders: Option<[u8; 32]>,
    pub reef_orders: Option<[u8; 32]>,
    /// Immutable transcript: both sides' sealed orders per round, written at
    /// reveal time. This is the match receipt committed back to base layer.
    pub transcript: [RoundRecord; MAX_ROUNDS as usize],
}

impl MatchSession {
    pub const LEN: usize = 8        // session_id
        + 32                        // player
        + 32                        // reef
        + 1                         // round
        + 2                         // phase (worst-case enum tag padding)
        + (1 + 32) * 2              // player_orders, reef_orders options
        + (64 * MAX_ROUNDS as usize); // transcript
}

#[account]
pub struct SealedOrders {
    pub session_id: u64,
    pub owner: Pubkey,
    /// The round this blob was sealed for. Orders for a round can only be
    /// sealed once — sealing is binding.
    pub round: u8,
    pub blob: Option<[u8; 32]>,
}

impl SealedOrders {
    pub const LEN: usize = 8 + 32 + 1 + (1 + 32);
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub struct RoundRecord {
    pub player: [u8; 32],
    pub reef: [u8; 32],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum SessionPhase {
    /// Accepting sealed orders for the current round.
    Sealing,
    /// Current round revealed; awaiting `next_round`.
    Revealed,
    /// All five rounds revealed; ready to finalize.
    Complete,
}

#[error_code]
pub enum SessionError {
    #[msg("Orders for this round are already sealed.")]
    AlreadySealed,
    #[msg("Both sides must seal orders first.")]
    MissingOrders,
    #[msg("The session is not accepting seals right now.")]
    NotSealingPhase,
    #[msg("The round has not been revealed yet.")]
    NotRevealed,
    #[msg("Only a participant of this session can do this.")]
    NotAParticipant,
    #[msg("Only the owner of these orders can seal them.")]
    NotOwner,
    #[msg("The match is not complete yet.")]
    MatchNotComplete,
    #[msg("Arithmetic overflow.")]
    MathOverflow,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum AccountType {
    Session { session_id: u64, player: Pubkey },
    Orders { session_id: u64, owner: Pubkey },
}

fn derive_seeds_from_account_type(account_type: &AccountType) -> Vec<Vec<u8>> {
    match account_type {
        AccountType::Session { session_id, player } => {
            vec![
                SESSION_SEED.to_vec(),
                session_id.to_le_bytes().to_vec(),
                player.to_bytes().to_vec(),
            ]
        }
        AccountType::Orders { session_id, owner } => {
            vec![
                ORDERS_SEED.to_vec(),
                session_id.to_le_bytes().to_vec(),
                owner.to_bytes().to_vec(),
            ]
        }
    }
}
