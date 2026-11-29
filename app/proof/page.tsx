import Link from "next/link";
import { SOLANA_CONFIG } from "@/utils/constants";

interface ProofState {
  recentSignatures: Array<{ signature: string; slot: number; blockTime: number | null; err: unknown }>;
  rpcError: string | null;
  rpcUrl: string;
}

const PROGRAM_ID = SOLANA_CONFIG.PROGRAM_ID;
const NETWORK = SOLANA_CONFIG.NETWORK;
const HELIUS_RPC = SOLANA_CONFIG.RPC_URL || "";
const FALLBACK_RPC = "https://api.devnet.solana.com";
const rpcUrl = HELIUS_RPC || FALLBACK_RPC;

async function fetchRecentSignatures(): Promise<ProofState> {
  const empty: ProofState = { recentSignatures: [], rpcError: null, rpcUrl };
  if (NETWORK !== "devnet" && NETWORK !== "testnet") {
    return { ...empty, rpcError: `This deployment targets ${NETWORK}, not devnet.` };
  }
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getSignaturesForAddress",
        params: [PROGRAM_ID, { limit: 5 }],
      }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) {
      return { ...empty, rpcError: `RPC responded ${res.status}.` };
    }
    const json = (await res.json()) as {
      result?: Array<{ signature: string; slot: number; blockTime: number | null; err: unknown }>;
      error?: { message?: string };
    };
    if (json.error) {
      return { ...empty, rpcError: `RPC error: ${json.error.message || "unknown"}.` };
    }
    return {
      rpcUrl,
      rpcError: null,
      recentSignatures: (json.result || []).slice(0, 5),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    return { ...empty, rpcError: `Could not reach the devnet RPC (${message}).` };
  }
}

function explorerUrl(signature: string) {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

function solscanUrl(signature: string) {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

export const dynamic = "force-dynamic";

export default async function ProofPage() {
  const proof = await fetchRecentSignatures();
  const programExplorer = `https://explorer.solana.com/address/${PROGRAM_ID}?cluster=devnet`;

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#0b1418",
        color: "#e8dfc8",
        padding: 24,
        fontFamily: "Georgia, serif",
      }}
    >
      <div style={{ maxWidth: 720, margin: "0 auto" }}>
        <div style={{ letterSpacing: "0.25em", fontSize: 12, color: "#9a7b3f" }}>PIR8 · SOLANA DEVNET PROOF</div>
        <h1 style={{ fontSize: 30, margin: "8px 0 4px" }}>On-chain evidence</h1>
        <p style={{ color: "#b8ab8a", margin: "0 0 24px" }}>
          What runs on Solana devnet today, what runs off-chain, and where to verify each claim yourself.
        </p>

        <section style={{ border: "1px solid #2a4a44", borderRadius: 10, padding: 18, marginBottom: 18 }}>
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Canonical program</h2>
          <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
            The Anchor program deployed to devnet that powers on-chain matches:
          </p>
          <code style={{ display: "block", background: "#0e1f1c", padding: 10, borderRadius: 8, wordBreak: "break-all", fontSize: 13, color: "#8fd6c2" }}>
            {PROGRAM_ID}
          </code>
          <p style={{ margin: "10px 0 0", fontSize: 14 }}>
            Verify the deployed program on{" "}
            <a href={programExplorer} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
              Solana Explorer
            </a>{" "}
            or{" "}
            <a
              href={`https://solscan.io/account/${PROGRAM_ID}?cluster=devnet`}
              style={{ color: "#4fb8a8" }}
              rel="noreferrer noopener"
              target="_blank"
            >
              Solscan
            </a>
            .
          </p>
        </section>

        <section style={{ border: "1px solid #2a4a44", borderRadius: 10, padding: 18, marginBottom: 18 }}>
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>What is on-chain vs practice</h2>
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.8, color: "#b8ab8a" }}>
            <li>
              <strong style={{ color: "#e8dfc8" }}>On-chain (devnet):</strong> the Anchor program above handles
              match create/join, moves, and settlement for wallet games. Connect a wallet in the app and start an
              on-chain battle to produce a real devnet transaction you can inspect.
            </li>
            <li>
              <strong style={{ color: "#e8dfc8" }}>Session keys (designed, not enforced yet):</strong> gameplay is
              meant to run on a limited session key so your main wallet never signs each move. The wallet flow
              exists; enforcement is not complete — treat session-key delegation as designed but not fully
              implemented.
            </li>
            <li>
              <strong style={{ color: "#e8dfc8" }}>Off-chain practice:</strong> the instant-play skirmish, the
              agent (Byte) API, and this spectator view run entirely off-chain against an AI. They are real game
              logic, but they produce no transactions and make no on-chain claims.
            </li>
          </ul>
        </section>

        <section style={{ border: "1px solid #2a4a44", borderRadius: 10, padding: 18, marginBottom: 18 }}>
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Recent program transactions</h2>
          {proof.rpcError ? (
            <p style={{ color: "#d6a24f", fontSize: 14, margin: 0 }}>
              Live RPC lookup unavailable right now ({proof.rpcError}). Verify the program directly on{" "}
              <a href={programExplorer} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                Solana Explorer
              </a>
              .
            </p>
          ) : proof.recentSignatures.length === 0 ? (
            <p style={{ color: "#d6a24f", fontSize: 14, margin: 0 }}>
              No transactions found for this program on devnet right now. That is the honest status: the program
              is deployed, but no match activity has been recorded recently. Start a wallet battle in the app to
              create one, then refresh this page.
            </p>
          ) : (
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {proof.recentSignatures.map((sig) => (
                <li key={sig.signature} style={{ padding: "8px 0", borderBottom: "1px solid #1a3a34", fontSize: 13 }}>
                  <div style={{ wordBreak: "break-all", color: "#8fd6c2" }}>{sig.signature}</div>
                  <div style={{ color: "#b8ab8a", marginTop: 4 }}>
                    slot {sig.slot} ·{" "}
                    {sig.err ? (
                      <span style={{ color: "#d67f7f" }}>failed on-chain</span>
                    ) : (
                      <span style={{ color: "#7fc98f" }}>confirmed</span>
                    )}{" "}
                    ·{" "}
                    <a href={explorerUrl(sig.signature)} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                      Explorer
                    </a>{" "}
                    ·{" "}
                    <a href={solscanUrl(sig.signature)} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                      Solscan
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p style={{ color: "#7a6f56", fontSize: 12, marginTop: 12, margin: "12px 0 0" }}>
            Queried live via {proof.rpcUrl === FALLBACK_RPC ? "the public devnet RPC" : "the configured RPC"} —
            no mock data, no cached claims. A missing signature list is reported as missing, not faked.
          </p>
        </section>

        <section style={{ border: "1px solid #2a4a44", borderRadius: 10, padding: 18, marginBottom: 18 }}>
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Judge path: create a verifiable transaction</h2>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.8, color: "#b8ab8a" }}>
            <li>Open the app and connect a Phantom/Solflare wallet (devnet airdrop funds if needed).</li>
            <li>Start an on-chain battle from the challenge flow.</li>
            <li>Make one move. The move is submitted to the program above and lands on devnet.</li>
            <li>Return here — the newest signature appears under “Recent program transactions” with links.</li>
          </ol>
        </section>

        <p style={{ fontSize: 13 }}>
          <Link href="/" style={{ color: "#4fb8a8" }}>
            ← Back to the game
          </Link>
        </p>
      </div>
    </main>
  );
}
