import Link from "next/link";
import { Connection } from "@solana/web3.js";
import { SOLANA_CONFIG } from "@/utils/constants";
import {
  RECORDED_CALLBACK_URL,
  REQUEST_SIGNATURE,
  VOYAGE_FORECAST_ACTIVATION_URL,
  VOYAGE_ORACLE_RATE_URL,
  VRF_DEBUG_SETTLE_URL,
} from "@/lib/weatherProof";
import { inspectWeatherReceipt } from "@/lib/server/weatherReceipt.mjs";
import idl from "../../public/idl/pir8_game.json";

interface ProofState {
  recentSignatures: Array<{ signature: string; slot: number; blockTime: number | null; err: unknown }>;
  rpcError: string | null;
  rpcUrl: string;
}

const PROGRAM_ID = SOLANA_CONFIG.PROGRAM_ID;
const NETWORK = SOLANA_CONFIG.NETWORK;
const FALLBACK_RPC = "https://api.devnet.solana.com";
const rpcUrl = FALLBACK_RPC;

async function fetchRecentSignatures(): Promise<ProofState> {
  const empty: ProofState = { recentSignatures: [], rpcError: null, rpcUrl };
  if (NETWORK !== "devnet") {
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
  } catch {
    return { ...empty, rpcError: "public devnet RPC unreachable." };
  }
}

function explorerUrl(signature: string) {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

function solscanUrl(signature: string) {
  return `https://solscan.io/tx/${signature}?cluster=devnet`;
}

function accountUrl(address: string) {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}

const REQUEST_BASE58 = /^[1-9A-HJ-NP-Za-km-z]{64,88}$/;

/** Server-side inspection of one finalized devnet request via the shared
 *  receipt logic — public RPC only, read-only, no signing. */
async function readWeather(signature: string) {
  if (NETWORK !== "devnet" || PROGRAM_ID !== idl.address) return null;
  try {
    // The local web3 ambient shim only types the commitment-argument
    // constructor; the runtime accepts a full ConnectionConfig.
    const ConfiguredConnection = Connection as unknown as new (
      endpoint: string,
      config: {
        commitment: "finalized";
        disableRetryOnRateLimit: boolean;
        fetch: (url: string | URL, options?: RequestInit) => Promise<Response>;
      },
    ) => Connection;
    const rpc = new ConfiguredConnection(FALLBACK_RPC, {
      commitment: "finalized",
      disableRetryOnRateLimit: true,
      fetch: (url, options) =>
        fetch(url, {
          ...options,
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        }),
    });
    return await inspectWeatherReceipt(rpc, signature, idl);
  } catch {
    return null;
  }
}

export const dynamic = "force-dynamic";

export default async function ProofPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string | string[] }>;
}) {
  const { request } = await searchParams;
  const signature =
    request === undefined
      ? REQUEST_SIGNATURE
      : typeof request === "string"
        ? request
        : "";
  const [proof, receipt] = await Promise.all([
    fetchRecentSignatures(),
    readWeather(signature),
  ]);
  // The .mjs inspector returns untyped data; name the delivery shape once.
  const delivery =
    receipt &&
    receipt.status === "fulfilled" &&
    "delivery" in receipt &&
    receipt.delivery
      ? (receipt.delivery as {
          weather: string;
          duration: number;
          unit: string;
          outcome: string;
          signature: string;
          slot: number;
        })
      : null;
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
        <h1 style={{ fontSize: 30, margin: "8px 0 4px" }}>Weather on Solana devnet</h1>
        <p style={{ color: "#b8ab8a", margin: "0 0 24px" }}>
          Check the request, the oracle callback and the game they belong to. No wallet required.
        </p>

        <section style={{ border: "1px solid #2a4a44", borderRadius: 10, padding: 18, marginBottom: 18 }}>
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>MagicBlock VRF weather</h2>
          <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
            Blackwater is scripted practice. This receipt is from a separate on-chain game.
          </p>
          {signature === REQUEST_SIGNATURE && (
            <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
              Game 808343884 · active Voyage · December 21, 2026 — the callback queued Calm for
              five rounds. The follow-up rounds activated that forecast and settled at the oracle-priced
              6 gold/port rate. No route had been claimed, so this does not demonstrate a positive payout.
            </p>
          )}
          {REQUEST_BASE58.test(signature) ? (
            <p style={{ margin: "0 0 10px", fontSize: 13, wordBreak: "break-all" }}>
              <a href={explorerUrl(signature)} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                1. Inspect request
              </a>
            </p>
          ) : null}
          {receipt === null ? (
            <>
              <p style={{ color: "#d6a24f", fontSize: 14, margin: "0 0 10px" }}>
                Could not verify this request on finalized Solana devnet. Check the signature or try
                again.
              </p>
              {signature === REQUEST_SIGNATURE && (
                <p style={{ margin: "0 0 10px", fontSize: 13 }}>
                  <a href={RECORDED_CALLBACK_URL} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                    Open recorded callback on Explorer (live check unavailable)
                  </a>
                </p>
              )}
            </>
          ) : (
            <>
              <p style={{ margin: "0 0 6px", fontSize: 14, color: "#b8ab8a" }}>
                Request at slot {receipt.slot} ·{" "}
                {receipt.priority ? "high" : "standard"} priority
              </p>
              <p style={{ margin: "0 0 6px", fontSize: 13, wordBreak: "break-all" }}>
                game{" "}
                <a href={accountUrl(receipt.game)} style={{ color: "#8fd6c2" }} rel="noreferrer noopener" target="_blank">
                  {receipt.game}
                </a>
                {" · "}tracker{" "}
                <a href={accountUrl(receipt.tracker)} style={{ color: "#8fd6c2" }} rel="noreferrer noopener" target="_blank">
                  {receipt.tracker}
                </a>
              </p>
              <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
                Tracker at slot {receipt.observedSlot}: {receipt.requests} request(s),{" "}
                {receipt.settlements} settlement(s), including manual actions.
              </p>
              {delivery ? (
                <p style={{ margin: "0 0 10px", fontSize: 14 }}>
                  <strong style={{ color: "#7fc98f" }}>Verified oracle callback</strong>{" "}
                  {delivery.weather} for {delivery.duration}{" "}
                  {delivery.unit} ({delivery.outcome}) —{" "}
                  <a href={explorerUrl(delivery.signature)} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                    2. Inspect callback at slot {delivery.slot}
                  </a>
                </p>
              ) : receipt.status === "pending" ? (
                <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
                  Request accepted. No settlement recorded. The tracker cannot tell whether the
                  oracle still has it queued.
                </p>
              ) : receipt.status === "multiple-requests" ? (
                <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
                  Multiple requests: this inspector cannot certify a single attempt.
                </p>
              ) : (
                <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a" }}>
                  Settlement source unverified. A manual settlement is not an oracle callback.
                </p>
              )}
            </>
          )}
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.8, color: "#b8ab8a" }}>
            <li>
              <a href={VOYAGE_FORECAST_ACTIVATION_URL} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                Forecast activation wrap
              </a>{" "}
              — the next round boundary made queued Calm active.
            </li>
            <li>
              <a href={VOYAGE_ORACLE_RATE_URL} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                Oracle-priced settlement wrap
              </a>{" "}
              — settlement logs use the Calm 6 gold/port rate; payout is 0 because no route was claimed.
            </li>
            <li>
              <a href={VRF_DEBUG_SETTLE_URL} style={{ color: "#4fb8a8" }} rel="noreferrer noopener" target="_blank">
                Manual comparison from another game (not VRF)
              </a>{" "}
              — dev tooling that applied fog by hand; the inspector above will not certify it as an
              oracle callback.
            </li>
            <li>
              <Link href="/?voyage=blackwater" style={{ color: "#4fb8a8" }}>
                Play scripted Blackwater
              </Link>{" "}
              — practice mode stays off-chain; nothing here claims otherwise.
            </li>
          </ul>
          {signature === REQUEST_SIGNATURE && (
            <p style={{ margin: "12px 0 0", fontSize: 14 }}>
              <Link
                href="/?voyage=gambit&forecast=808343884"
                style={{
                  display: "inline-block",
                  padding: "8px 16px",
                  border: "1px solid #4fb8a8",
                  borderRadius: 999,
                  color: "#8fd6c2",
                  textDecoration: "none",
                }}
              >
                Sail this forecast
              </Link>{" "}
              <span style={{ color: "#b8ab8a", fontSize: 13 }}>
                Practice these recorded Calm conditions locally — a what-if encounter,
                not an on-chain match.
              </span>
            </p>
          )}
          {request !== undefined && (
            <p style={{ margin: "10px 0 0", fontSize: 13 }}>
              <Link href="/proof" style={{ color: "#4fb8a8" }}>
                Inspect the default devnet request
              </Link>
            </p>
          )}
        </section>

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
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Sealed orders inside a Private Ephemeral Rollup</h2>
          <p style={{ margin: "0 0 10px", fontSize: 14, color: "#b8ab8a", lineHeight: 1.7 }}>
            Captain&apos;s Gambit orders are simultaneous and hidden — the exact problem MagicBlock&apos;s
            Private Ephemeral Rollups exist for. The <code>pir8-match-session</code> program (
            <a
              href="https://explorer.solana.com/address/DWF1KGBoW2ZzuZiKFu9oT9H3KMMygowRp3FkXym5mEwU?cluster=devnet"
              style={{ color: "#4fb8a8" }}
              rel="noreferrer noopener"
              target="_blank"
            >
              deployed on devnet
            </a>
            ) runs the protocol end-to-end: each side&apos;s round orders are written into a per-owner PDA
            delegated to the devnet TEE validator, where an ephemeral permission makes it unreadable to
            anyone but the owner — including the opponent and any observer. Once both sides seal, the
            reveal flips permissions public in one atomic instruction, and after five rounds the full
            transcript commits back to base layer as an inspectable receipt.
          </p>
          <ul style={{ margin: "0 0 10px", paddingLeft: 20, fontSize: 14, lineHeight: 1.8, color: "#b8ab8a" }}>
            <li>
              <strong style={{ color: "#e8dfc8" }}>Verified hidden:</strong> across five rounds, an observer
              keypair&apos;s authenticated TEE reads of both sealed order PDAs returned nothing while the
              owner&apos;s reads succeeded — privacy enforced inside the TEE, not by client convention.
            </li>
            <li>
              <strong style={{ color: "#e8dfc8" }}>Atomic simultaneous reveal:</strong> the round transcript
              each round exactly matched what both sides had sealed, and became readable to anyone only
              after both commitments were in.
            </li>
            <li>
              <strong style={{ color: "#e8dfc8" }}>Base-layer receipt:</strong>{" "}
              <a
                href="https://explorer.solana.com/tx/f99u6efAHFjjE7TKxJDRGFQJk5hvMe9LqecfDi6vBkLuAQxtuyWeKXtPbRgn3nAujPQwMfSxJ9PwSy7e4f11kJa?cluster=devnet"
                style={{ color: "#4fb8a8" }}
                rel="noreferrer noopener"
                target="_blank"
              >
                the finalize transaction
              </a>{" "}
              committed the five-round transcript; the{" "}
              <a
                href="https://explorer.solana.com/address/ZHNLKFJ37PvhkX2K1jMLSpJut3ATkBoYSYaAnXYAHE2?cluster=devnet"
                style={{ color: "#4fb8a8" }}
                rel="noreferrer noopener"
                target="_blank"
              >
                session account
              </a>{" "}
              is the match receipt. The{" "}
              <a
                href="https://explorer.solana.com/tx/3r4Kczu89JrZe1ETmKKGsy7FJ5wFzGPKao5iHY9Z9JKf6BbaMbGBDoB8cknGax15bXA2jemXEwfeu8a9gPdZSnBB?cluster=devnet"
                style={{ color: "#4fb8a8" }}
                rel="noreferrer noopener"
                target="_blank"
              >
                create+delegate transaction
              </a>{" "}
              shows all three PDAs delegated in one atomic step.
            </li>
          </ul>
          <p style={{ margin: 0, fontSize: 13, color: "#8a7d5e", lineHeight: 1.6 }}>
            This is live in the practice client: when the reef-signer service is reachable, confirming
            orders in a Captain&apos;s Gambit seals them inside the Private ER, reef seals independently
            server-side, the reveal is atomic, and resolution consumes the chain transcript — the victory
            screen links the committed match receipt. If the chain is unreachable the game falls back to
            local resolution and says so honestly. Honest boundary, in the same tradition as the rest of
            this page: resolution still executes client-side — what the rollup protocol guarantees is that
            orders are binding once sealed, hidden until both sides commit, revealed simultaneously, and
            immutable once committed. Reproduce the protocol proof with{" "}
            <code>pnpm tsx scripts/match-session/prove.ts</code> and the live-client path with{" "}
            <code>pnpm tsx scripts/test-live-integration.ts</code>; both exit non-zero if any privacy or
            transcript check fails.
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
          <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>How to check the logs</h2>
          <ol style={{ margin: 0, paddingLeft: 20, fontSize: 14, lineHeight: 1.8, color: "#b8ab8a" }}>
            <li>
              Open the request and find{" "}
              <code style={{ color: "#8fd6c2" }}>RequestWeatherRandomness</code> and a successful call
              to the MagicBlock VRF program.
            </li>
            <li>
              In the separate callback transaction, find{" "}
              <code style={{ color: "#8fd6c2" }}>CallbackWeatherRandomness</code> and{" "}
              <code style={{ color: "#8fd6c2" }}>Weather settled</code> or{" "}
              <code style={{ color: "#8fd6c2" }}>Weather queued</code>. Ignore failed transactions and{" "}
              <code style={{ color: "#8fd6c2" }}>DebugSettleWeather</code>.
            </li>
            <li>Compare the game and weather tracker addresses in both transactions.</li>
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
