/**
 * Client-side transaction builder for PIR8 game
 *
 * Users sign their own transactions and pay their own gas fees.
 * All instruction calls match the actual Rust program in programs/pir8-game/src/lib.rs.
 */

import { AnchorProvider, Program, Idl, BN } from "@coral-xyz/anchor";
import {
  Connection,
  PublicKey,
  Transaction,
  SystemProgram,
} from "@solana/web3.js";
import { SOLANA_CONFIG } from "@/utils/constants";
import { getGamePDA, getAgentRegistryPDA, getWeatherPDA } from "../anchor";
import { CHAIN_WEATHER_ECONOMY } from "../engine/weather";

/** Default MagicBlock VRF oracle queue on devnet */
export const DEFAULT_VRF_QUEUE = new PublicKey(
  process.env['NEXT_PUBLIC_VRF_QUEUE'] ||
    "Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh",
);
import type { WalletAdapter } from "@coral-xyz/anchor";

// ============================================================================
// IDL LOADING
// ============================================================================

let cachedIdl: Idl | null = null;
let cachedProgramId: PublicKey | null = null;

async function getIdl(): Promise<Idl> {
  if (cachedIdl) return cachedIdl;

  try {
    const response = await fetch("/idl/pir8_game.json");
    if (response.ok) {
      cachedIdl = await response.json();
      return cachedIdl!;
    }
  } catch (error) {
    console.warn("Could not load IDL from public folder:", error);
  }

  throw new Error(
    "Could not load program IDL. Make sure anchor build has been run and public/idl/pir8_game.json exists.",
  );
}

async function getResolvedProgramId(): Promise<PublicKey> {
  if (cachedProgramId) return cachedProgramId;

  const idl = await getIdl();
  const idlWithAddress = idl as unknown as { address?: unknown };
  const idlAddress = typeof idlWithAddress.address === "string"
    ? idlWithAddress.address
    : null;
  const configuredAddress = SOLANA_CONFIG.PROGRAM_ID;

  if (idlAddress && configuredAddress && idlAddress !== configuredAddress) {
    throw new Error(
      `Program ID mismatch: NEXT_PUBLIC_PROGRAM_ID=${configuredAddress} but IDL address=${idlAddress}. Regenerate or replace the stale configuration so both point to the deployed PIR8 program.`,
    );
  }

  const resolvedAddress = idlAddress || configuredAddress;
  if (!resolvedAddress) {
    throw new Error("Program ID is missing from both NEXT_PUBLIC_PROGRAM_ID and public/idl/pir8_game.json");
  }

  cachedProgramId = new PublicKey(resolvedAddress);
  return cachedProgramId;
}

// ============================================================================
// WALLET ADAPTER HELPER
// ============================================================================

/**
 * Create a WalletAdapter-compatible object from useWallet hook output.
 * Handles different wallet object structures (Phantom, Solflare, etc.)
 */
export const createWalletAdapter = (
  wallet: { publicKey?: PublicKey | null; adapter?: { publicKey?: PublicKey | null; signTransaction?: Function; signAllTransactions?: Function }; signTransaction?: Function; signAllTransactions?: Function },
  publicKey?: PublicKey | null,
): WalletAdapter => {
  const actualPublicKey =
    publicKey || wallet?.publicKey || wallet?.adapter?.publicKey;
  const signTransaction =
    wallet?.signTransaction || wallet?.adapter?.signTransaction;
  const signAllTransactions =
    wallet?.signAllTransactions || wallet?.adapter?.signAllTransactions;

  if (!actualPublicKey) {
    throw new Error("Wallet not connected - no public key found");
  }

  if (!signTransaction) {
    throw new Error("Wallet not connected - no signTransaction method found");
  }

  return {
    publicKey: actualPublicKey,
    signTransaction: signTransaction.bind(wallet?.adapter || wallet),
    signAllTransactions: signAllTransactions?.bind(wallet?.adapter || wallet),
  } as WalletAdapter;
};

// ============================================================================
// PROGRAM INITIALIZATION
// ============================================================================

export const getClientProgram = async (
  wallet: WalletAdapter,
): Promise<Program> => {
  if (!wallet || !wallet.publicKey) {
    throw new Error("Wallet not connected");
  }

  const rpcUrl =
    SOLANA_CONFIG.RPC_URL && !SOLANA_CONFIG.RPC_URL.includes("YOUR_API_KEY")
      ? SOLANA_CONFIG.RPC_URL
      : "https://api.devnet.solana.com";

  console.info("[pir8] Connecting to RPC:", rpcUrl.replace(/https:\/\/[^@]+@/, "https://***@"));

  const connection = new Connection(rpcUrl, "confirmed");
  const provider = new AnchorProvider(connection, wallet, {
    commitment: "confirmed",
  });

  const idl = await getIdl();
  const programId = await getResolvedProgramId();

  // Modern Anchor IDLs (0.30+) include an "address" field. Try the 2-arg
  // constructor first (idl + provider). If that fails (e.g. SDK version
  // mismatch), fall back to the explicit 3-arg form.
  try {
    return new (Program as any)(idl, provider) as Program;
  } catch {
    console.warn("[pir8] 2-arg Program constructor failed, trying 3-arg with explicit programId");
    return new (Program as any)(idl, programId, provider) as Program;
  }
};

const resolveProgramMethod = (
  program: Program,
  camelCaseName: string,
  snakeCaseName: string,
) => {
  const methods = (program as any).methods as Record<string, (...args: any[]) => any> | undefined;
  const method = methods?.[camelCaseName] ?? methods?.[snakeCaseName];

  if (!method) {
    throw new Error(
      `Instruction method not found: tried "${camelCaseName}" and "${snakeCaseName}" on Program.methods`,
    );
  }

  return method.bind(methods);
};

// ============================================================================
// GAME LIFECYCLE TRANSACTION BUILDERS
// ============================================================================

/** Create a new game lobby */
export const buildCreateGameTx = async (
  wallet: WalletAdapter,
  gameId: number,
  mode: "Casual" | "Competitive" | "AgentArena" = "Casual",
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  // New Casual games opt into the v2 route economy on chain only when the
  // feature flag is on; the program canonicalizes these fields anyway.
  const modeArg =
    mode === "Casual" && CHAIN_WEATHER_ECONOMY
      ? ({ voyage: { intercepts: [0, 0, 0, 0], queued: null } } as never)
      : ({ [mode.toLowerCase()]: {} } as never);

  return await resolveProgramMethod(program, "createGame", "create_game")(
    new BN(gameId),
    modeArg,
  )
    .accounts({
      game: gamePDA,
      authority: wallet.publicKey!,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

/** Join an existing game lobby */
export const buildJoinGameTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "joinGame", "join_game")()
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

/** Start a game (authority only, requires MIN_PLAYERS) */
export const buildStartGameTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "startGame", "start_game")()
    .accounts({
      game: gamePDA,
      authority: wallet.publicKey!,
    })
    .transaction();
};

// ============================================================================
// GAMEPLAY TRANSACTION BUILDERS
// ============================================================================

/** Move a ship to a new position */
export const buildMoveShipTx = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
  toX: number,
  toY: number,
  decisionTimeMs?: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "moveShip", "move_ship")(
    shipId,
    toX,
    toY,
    decisionTimeMs ? new BN(decisionTimeMs) : null,
  )
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Attack an enemy ship */
export const buildAttackShipTx = async (
  wallet: WalletAdapter,
  gameId: number,
  attackerShipId: string,
  targetShipId: string,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "attackShip", "attack_ship")(
    attackerShipId,
    targetShipId,
  )
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Claim a territory (ship must be on the tile) */
export const buildClaimTerritoryTx = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "claimTerritory", "claim_territory")(
    shipId,
  )
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Voyage mode: publicly order a frigate to intercept a route cell (x,y) */
export const buildInterceptRouteTx = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
  x: number,
  y: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "interceptRoute", "intercept_route")(
    shipId,
    x,
    y,
  )
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Collect resources from all controlled territories */
export const buildCollectResourcesTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "collectResources", "collect_resources")()
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Build a new ship at a controlled port */
export const buildBuildShipTx = async (
  wallet: WalletAdapter,
  gameId: number,
  shipType: "sloop" | "frigate" | "galleon" | "flagship",
  portX: number,
  portY: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  const shipTypeEnum = { [shipType]: {} } as never;

  return await resolveProgramMethod(program, "buildShip", "build_ship")(
    shipTypeEnum,
    portX,
    portY,
  )
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Scan a coordinate to reveal its type */
export const buildScanCoordinateTx = async (
  wallet: WalletAdapter,
  gameId: number,
  coordinateX: number,
  coordinateY: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "scanCoordinate", "scan_coordinate")(
    coordinateX,
    coordinateY,
  )
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Activate Ghost Fleet stealth mode (costs 200 gold) */
export const buildActivateGhostFleetTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "activateGhostFleet", "activate_ghost_fleet")()
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** End the current turn */
export const buildEndTurnTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "endTurn", "end_turn")()
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Check and complete game if victory conditions are met */
export const buildCheckAndCompleteGameTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "checkAndCompleteGame", "check_and_complete_game")()
    .accounts({
      game: gamePDA,
      player: wallet.publicKey!,
    })
    .transaction();
};

/** Claim winnings from a completed game (winner only) */
export const buildClaimWinningsTx = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  return await resolveProgramMethod(program, "claimWinnings", "claim_winnings")()
    .accounts({
      game: gamePDA,
      winner: wallet.publicKey!,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

// ============================================================================
// VRF WEATHER TRANSACTION BUILDERS
// ============================================================================

export interface WeatherRequestState {
  pendingSeed: number;
  requestCount: number;
  fulfilledCount: number;
}

/** Request VRF weather for a game (authority only). Fresh non-zero seed per attempt. */
export const buildRequestWeatherTx = async (
  wallet: WalletAdapter,
  gameId: number,
  clientSeed: number,
  highPriority = false,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);
  const [weatherPDA] = getWeatherPDA(gamePDA);

  return await resolveProgramMethod(program, "requestWeatherRandomness", "request_weather_randomness")(
    clientSeed,
    highPriority,
  )
    .accounts({
      game: gamePDA,
      weather: weatherPDA,
      authority: wallet.publicKey!,
      oracleQueue: DEFAULT_VRF_QUEUE,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

export const requestWeather = async (
  wallet: WalletAdapter,
  gameId: number,
  highPriority = false,
): Promise<{ signature: string; seed: number }> => {
  // Fresh non-zero caller seed per attempt. Exclude the live pending seed so
  // a retry can never alias the outstanding request on the legacy deployed
  // program (the new program binds attempts, but devnet may lag the upgrade).
  const pending = (await fetchWeatherState(wallet, gameId))?.pendingSeed ?? 0;
  let seed = 0;
  do {
    seed = crypto.getRandomValues(new Uint8Array(1))[0] ?? 0;
  } while (seed === 0 || seed === pending);
  const tx = await buildRequestWeatherTx(wallet, gameId, seed, highPriority);
  const signature = await executeTransaction(wallet, tx);
  return { signature, seed };
};

/**
 * DEV-ONLY deterministic randomness presets for the demo.
 * `random_u8_with_range` scans bytes[31] first and returns 1 + (b % 100)
 * when b < 200, so fixing bytes[31] fixes the roll; bytes[0] fixes the
 * duration via 2 + (bytes[0] % 4).
 */
export const WEATHER_DEMO_PRESETS = {
  calm: { label: 'Calm seas', bytes31: 19, bytes0: 1 },
  storm: { label: 'Storm', bytes31: 74, bytes0: 2 },
  fog: { label: 'Fog', bytes31: 94, bytes0: 0 },
} as const;
export type WeatherDemoPreset = keyof typeof WEATHER_DEMO_PRESETS;

/** DEV-ONLY: settle pending weather without the oracle (authority only). */
export const debugSettleWeather = async (
  wallet: WalletAdapter,
  gameId: number,
  preset?: WeatherDemoPreset,
): Promise<string> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);
  const [weatherPDA] = getWeatherPDA(gamePDA);
  let randomness: number[];
  if (preset) {
    const p = WEATHER_DEMO_PRESETS[preset];
    randomness = new Array(32).fill(0);
    randomness[0] = p.bytes0;
    randomness[31] = p.bytes31;
  } else {
    randomness = Array.from(crypto.getRandomValues(new Uint8Array(32)));
  }

  const tx = await resolveProgramMethod(program, "debugSettleWeather", "debug_settle_weather")(
    randomness,
  )
    .accounts({
      game: gamePDA,
      weather: weatherPDA,
      authority: wallet.publicKey!,
    })
    .transaction();
  return await executeTransaction(wallet, tx);
};

/** Read the per-game weather request tracker (null when never requested). */
export const fetchWeatherState = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<WeatherRequestState | null> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);
  const [weatherPDA] = getWeatherPDA(gamePDA);

  const account = (program as any).account as Record<
    string,
    { fetchNullable: (pk: PublicKey) => Promise<unknown> }
  > | undefined;
  if (!account?.["weatherState"]) {
    throw new Error("weatherState account adapter unavailable on this program client");
  }
  const raw = (await account["weatherState"].fetchNullable(weatherPDA)) as {
    pendingSeed: number; requestCount: unknown; fulfilledCount: unknown;
  } | null;
  if (!raw) return null;
  const num = (v: unknown) => (typeof v === "number" ? v : Number(v));
  return { pendingSeed: num(raw.pendingSeed), requestCount: num(raw.requestCount), fulfilledCount: num(raw.fulfilledCount) };
};

// ============================================================================
// SESSION KEY / DELEGATE TRANSACTION BUILDERS
// ============================================================================

/** Join a game via a delegated session key */
export const buildJoinGameViaDelegateTx = async (
  wallet: WalletAdapter,
  gameId: number,
  sessionKeyPubkey: PublicKey,
  ownerPubkey: PublicKey,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);
  const [agentPDA] = getAgentRegistryPDA(ownerPubkey);

  return await resolveProgramMethod(program, "joinGameViaDelegate", "join_game_via_delegate")()
    .accounts({
      game: gamePDA,
      sessionKey: sessionKeyPubkey,
      agent: agentPDA,
      owner: ownerPubkey,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

/** Move a ship via a delegated session key */
export const buildMoveShipViaDelegateTx = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
  toX: number,
  toY: number,
  sessionKeyPubkey: PublicKey,
  ownerPubkey: PublicKey,
  decisionTimeMs?: number,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);
  const [agentPDA] = getAgentRegistryPDA(ownerPubkey);

  return await resolveProgramMethod(program, "moveShipViaDelegate", "move_ship_via_delegate")(
    shipId,
    toX,
    toY,
    decisionTimeMs ? new BN(decisionTimeMs) : null,
  )
    .accounts({
      game: gamePDA,
      sessionKey: sessionKeyPubkey,
      agent: agentPDA,
      owner: ownerPubkey,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

// ============================================================================
// AGENT REGISTRATION
// ============================================================================

/** Register an agent (creates AgentRegistry PDA) */
export const buildRegisterAgentTx = async (
  wallet: WalletAdapter,
  name: string,
  version: string,
  twitter?: string,
  website?: string,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [agentPDA] = getAgentRegistryPDA(wallet.publicKey!);

  return await resolveProgramMethod(program, "registerAgent", "register_agent")(
    name,
    version,
    twitter ?? null,
    website ?? null,
  )
    .accounts({
      agent: agentPDA,
      owner: wallet.publicKey!,
      systemProgram: SystemProgram.programId,
    })
    .transaction();
};

/** Set or clear delegate for an agent */
export const buildDelegateAgentControlTx = async (
  wallet: WalletAdapter,
  delegatePubkey: PublicKey | null,
): Promise<Transaction> => {
  const program = await getClientProgram(wallet);
  const [agentPDA] = getAgentRegistryPDA(wallet.publicKey!);

  return await resolveProgramMethod(program, "delegateAgentControl", "delegate_agent_control")(
    delegatePubkey,
  )
    .accounts({
      agent: agentPDA,
      owner: wallet.publicKey!,
    })
    .transaction();
};

// ============================================================================
// TRANSACTION EXECUTION
// ============================================================================

export const executeTransaction = async (
  wallet: WalletAdapter,
  transaction: Transaction,
): Promise<string> => {
  if (!wallet.publicKey) {
    throw new Error("Wallet not connected");
  }

  if (!wallet.signTransaction) {
    throw new Error("Wallet cannot sign transactions");
  }

  const rpcUrl =
    SOLANA_CONFIG.RPC_URL && !SOLANA_CONFIG.RPC_URL.includes("YOUR_API_KEY")
      ? SOLANA_CONFIG.RPC_URL
      : "https://api.devnet.solana.com";

  const connection = new Connection(rpcUrl, "confirmed");

  const latestBlockhash = await connection.getLatestBlockhash();
  (transaction as any).recentBlockhash = latestBlockhash.blockhash;
  (transaction as any).feePayer = wallet.publicKey;

  try {
    const signedTx = await wallet.signTransaction(transaction);
    const rawTransaction = signedTx.serialize();
    const signature = await (connection as any).sendRawTransaction(rawTransaction, {
      preflightCommitment: "confirmed",
    });

    const confirmation = await (connection as any).confirmTransaction(
      {
        signature,
        blockhash: latestBlockhash.blockhash,
        lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
      },
      "confirmed",
    );

    if (confirmation?.value?.err) {
      throw new Error(
        `Transaction confirmed with error: ${JSON.stringify(confirmation.value.err)}`,
      );
    }

    return signature;
  } catch (error) {
    console.error("[pir8] executeTransaction failed:", error);
    throw error;
  }
};

// ============================================================================
// CONVENIENCE FUNCTIONS (wrap build + execute)
// ============================================================================

export const createGame = async (
  wallet: WalletAdapter,
  gameId: number,
  mode: "Casual" | "Competitive" | "AgentArena" = "Casual",
): Promise<string> => {
  const tx = await buildCreateGameTx(wallet, gameId, mode);
  return await executeTransaction(wallet, tx);
};

// Alias for backwards compatibility
export const initializeGame = createGame;

// Alias for backwards compatibility
export const joinGameViaDelegate = async (
  wallet: WalletAdapter,
  gameId: number,
  sessionKeyPubkey: PublicKey,
  ownerPubkey: PublicKey,
): Promise<string> => {
  const tx = await buildJoinGameViaDelegateTx(wallet, gameId, sessionKeyPubkey, ownerPubkey);
  return await executeTransaction(wallet, tx);
};

// Connection test helper
export const testProgramConnection = async (
  wallet: WalletAdapter,
): Promise<boolean> => {
  try {
    const program = await getClientProgram(wallet);
    const idl = await program.idl;
    return !!idl;
  } catch (error) {
    console.error("[pir8] Program connection test failed:", error);
    return false;
  }
};

export const joinGame = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<string> => {
  const tx = await buildJoinGameTx(wallet, gameId);
  return await executeTransaction(wallet, tx);
};

export const startGame = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<string> => {
  const tx = await buildStartGameTx(wallet, gameId);
  return await executeTransaction(wallet, tx);
};

export const moveShip = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
  toX: number,
  toY: number,
  decisionTimeMs?: number,
): Promise<string> => {
  const tx = await buildMoveShipTx(wallet, gameId, shipId, toX, toY, decisionTimeMs);
  return await executeTransaction(wallet, tx);
};

export const attackShip = async (
  wallet: WalletAdapter,
  gameId: number,
  attackerShipId: string,
  targetShipId: string,
): Promise<string> => {
  const tx = await buildAttackShipTx(wallet, gameId, attackerShipId, targetShipId);
  return await executeTransaction(wallet, tx);
};

export const claimTerritory = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
): Promise<string> => {
  const tx = await buildClaimTerritoryTx(wallet, gameId, shipId);
  return await executeTransaction(wallet, tx);
};

export const interceptRoute = async (
  wallet: WalletAdapter,
  gameId: number,
  shipId: string,
  coordinate: string,
): Promise<string> => {
  if (!/^[0-9],[0-9]$/.test(coordinate)) {
    throw new Error(`Malformed intercept coordinate: ${coordinate}`);
  }
  const [x, y] = coordinate.split(",").map(Number);
  const tx = await buildInterceptRouteTx(wallet, gameId, shipId, x as number, y as number);
  return await executeTransaction(wallet, tx);
};

export const collectResources = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<string> => {
  const tx = await buildCollectResourcesTx(wallet, gameId);
  return await executeTransaction(wallet, tx);
};

export const buildShip = async (
  wallet: WalletAdapter,
  gameId: number,
  shipType: "sloop" | "frigate" | "galleon" | "flagship",
  portX: number,
  portY: number,
): Promise<string> => {
  const tx = await buildBuildShipTx(wallet, gameId, shipType, portX, portY);
  return await executeTransaction(wallet, tx);
};

export const endTurn = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<string> => {
  const tx = await buildEndTurnTx(wallet, gameId);
  return await executeTransaction(wallet, tx);
};

export const scanCoordinate = async (
  wallet: WalletAdapter,
  gameId: number,
  x: number,
  y: number,
): Promise<string> => {
  const tx = await buildScanCoordinateTx(wallet, gameId, x, y);
  return await executeTransaction(wallet, tx);
};

export const claimWinnings = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<string> => {
  const tx = await buildClaimWinningsTx(wallet, gameId);
  return await executeTransaction(wallet, tx);
};

// ============================================================================
// READ-ONLY FUNCTIONS
// ============================================================================

import type { OnChainGameState } from "@/types/onChain";
import { onChainToGameState } from "./typeAdapters";

/** Fetch game state from chain and convert to client format */
export const fetchGameState = async (
  wallet: WalletAdapter,
  gameId: number,
): Promise<ReturnType<typeof onChainToGameState> | null> => {
  const program = await getClientProgram(wallet);
  const [gamePDA] = getGamePDA(gameId);

  const account = (program as any).account as Record<
    string,
    { fetchNullable: (pk: PublicKey) => Promise<unknown> }
  > | undefined;
  if (!account?.['pirateGame']) return null;
  // fetchNullable distinguishes "account not found" (null) from RPC/decode
  // errors, which propagate to the caller instead of being swallowed.
  const raw = await account['pirateGame'].fetchNullable(gamePDA);
  if (!raw) return null;
  return onChainToGameState(raw as OnChainGameState);
};

/** Fetch all game lobbies */
export const fetchLobbies = async (
  wallet: WalletAdapter,
): Promise<Array<{ publicKey: PublicKey; account: OnChainGameState }>> => {
  const program = await getClientProgram(wallet);

  try {
    const account = (program as any).account as Record<string, { all: () => Promise<Array<{ publicKey: PublicKey; account: unknown }>> }> | undefined;
    if (!account) return [];
    const games = await account['pirateGame']?.all();
    return games as Array<{ publicKey: PublicKey; account: OnChainGameState }>;
  } catch (e) {
    console.warn("Error fetching lobbies:", e);
    return [];
  }
};
