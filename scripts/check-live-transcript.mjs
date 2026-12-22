// Verify the browser-driven production session's transcript on the ER.
import { Connection, PublicKey, Keypair } from '@solana/web3.js';
import naclPkg from 'tweetnacl';
const nacl = naclPkg.default ?? naclPkg;
import { getAuthToken } from '@magicblock-labs/ephemeral-rollups-sdk';
import * as anchor from '@coral-xyz/anchor';
import * as fs from 'fs';

// Pass the player key as a JSON array argument — the browser stores it in
// localStorage under pir8.erPlayerKey.v1. Never commit a real key here.
const KEYJSON = JSON.parse(process.argv[2] ?? "null");
if (!KEYJSON) { console.error("usage: node scripts/check-live-transcript.mjs '<key-json-array>'"); process.exit(2); }
const TEE = 'https://devnet-tee.magicblock.app';
const TEE_WS = 'wss://devnet-tee.magicblock.app';

(async () => {
  const player = Keypair.fromSecretKey(Uint8Array.from(KEYJSON));
  console.log('player:', player.publicKey.toBase58());

  // find the session PDA from the create tx's accounts
  const base = new Connection('https://rpc.magicblock.app/devnet', 'confirmed');
  const sigs = await base.getSignaturesForAddress(player.publicKey, { limit: 5 });
  let sessionPda = null;
  for (const s of sigs) {
    const tx = await base.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
    if (!tx) continue;
    const touchesProgram = tx.transaction.message.instructions.some(i => (i.programId?.toBase58?.() || '').startsWith('DWF1KGBo'));
    if (touchesProgram) {
      // recover sessionId from the create_session instruction data:
      // 8-byte discriminator + u64 sessionId + 32-byte reef pubkey
      const ix = tx.transaction.message.instructions.find(i => (i.programId?.toBase58?.() || '').startsWith('DWF1KGBo'));
      function b58decode(str) {
        const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
        const bytes = [0];
        for (const ch of str) {
          let carry = A.indexOf(ch);
          for (let i = 0; i < bytes.length; i++) {
            carry += bytes[i] * 58;
            bytes[i] = carry & 0xff;
            carry >>= 8;
          }
          while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
        }
        for (const ch of str) { if (ch === '1') bytes.push(0); else break; }
        return Buffer.from(bytes.reverse());
      }
      const data = b58decode(ix.data);
      const sessionId = data.subarray(8, 16);
      console.log('create tx:', s.signature.slice(0, 32));
      console.log('sessionId LE hex:', sessionId.toString('hex'));
      const programId = new PublicKey('DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU');
      const [pda] = PublicKey.findProgramAddressSync(
        [Buffer.from('session'), sessionId, player.publicKey.toBuffer()],
        programId,
      );
      sessionPda = pda;
      console.log('derived session PDA:', sessionPda.toBase58());
      break;
    }
  }
  if (!sessionPda) { console.log('no create tx found'); process.exit(1); }

  const auth = await getAuthToken(TEE, player.publicKey, (m) => Promise.resolve(nacl.sign.detached(m, player.secretKey)));
  const tee = new Connection(`${TEE}?token=${auth.token}`, { wsEndpoint: `${TEE_WS}?token=${auth.token}`, commitment: 'confirmed' });

  const info = await tee.getAccountInfo(sessionPda);
  if (!info) { console.log('session not visible on ER'); process.exit(1); }
  console.log('session account:', info.data.length, 'bytes, owner:', info.owner.toBase58().slice(0, 12));

  // decode with the idl coder
  const idl = JSON.parse(fs.readFileSync('src/lib/idl/pir8_match_session.json', 'utf8'));
  const coder = new anchor.BorshAccountsCoder(idl);
  const decoded = coder.decode('MatchSession', Buffer.from(info.data));
  console.log('phase:', JSON.stringify(decoded.phase), 'round:', decoded.round?.toString?.() ?? decoded.round);
  console.log('transcript rounds:', decoded.transcript.length);
  for (const t of decoded.transcript) {
    const pb = Buffer.from(t.player).subarray(0, 9);
    const rb = Buffer.from(t.reef).subarray(0, 9);
    console.log(`  round blob p[${[...pb].join(',')}] r[${[...rb].join(',')}]`);
  }
})();
