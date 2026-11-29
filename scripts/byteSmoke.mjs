#!/usr/bin/env node
/**
 * Byte API deployment smoke test.
 *
 * Proves the public chain against a live deployment (production by default):
 * start -> repeated state probes -> retry-safe actions -> terminal state ->
 * post-completion reads -> spectator page.
 *
 * Usage:
 *   node scripts/byteSmoke.mjs [baseUrl]
 *   PIR8_SMOKE_URL=https://pir8app.netlify.app node scripts/byteSmoke.mjs
 */

const BASE = (process.argv[2] || process.env.PIR8_SMOKE_URL || "https://pir8app.netlify.app").replace(/\/$/, "");
const TIMEOUT_MS = Number(process.env.PIR8_SMOKE_TIMEOUT_MS || 10000);

const results = [];
let failures = 0;

function step(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `\n      ${String(detail).replace(/\n/g, "\n      ")}` : ""}`);
}

async function jsonFetch(url, init, timeoutMs = TIMEOUT_MS) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const raw = await res.text();
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      body = { parseError: "non-JSON body", raw: raw.slice(0, 200) };
    }
    return { status: res.status, body };
  } catch (error) {
    return { status: 0, body: { error: error instanceof Error ? error.message : String(error) } };
  }
}

async function textFetch(url, timeoutMs = TIMEOUT_MS) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, headers: res.headers, text: await res.text(), error: null };
  } catch (error) {
    return { status: 0, headers: new Headers(), text: "", error: error instanceof Error ? error.message : String(error) };
  }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function action(runId, actionName, extra = {}) {
  return jsonFetch(`${BASE}/api/byte/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId, action: actionName, ...extra }),
  });
}

async function main() {
  console.log(`Byte smoke against ${BASE}\n`);

  const start = await jsonFetch(`${BASE}/api/byte/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agentName: "ByteSmoke", difficulty: "novice" }),
  });
  const runId = start.body?.runId;
  step(
    "1. POST /api/byte/start returns runId",
    start.status === 200 && Boolean(runId),
    `status=${start.status} runId=${runId || "-"} error=${start.body?.error ?? "-"}`,
  );
  if (!runId) {
    console.log("\nAborting: no runId. Fix start before the rest of the chain can be proven.");
    process.exit(1);
  }

  const probes = [];
  for (let i = 0; i < 10; i++) {
    const r = await jsonFetch(`${BASE}/api/byte/state?runId=${encodeURIComponent(runId)}`);
    probes.push(r.status);
    if (i === 2) await delay(1500);
  }
  step(
    "2. 10/10 state probes succeed (immediate + delayed)",
    probes.every((s) => s === 200),
    `statuses=${probes.join(",")}`,
  );

  const firstKey = `smoke-${runId}-turn-1`;
  const firstBody = { expectedMoves: 0, idempotencyKey: firstKey };
  const first = await action(runId, "end_turn", firstBody);
  const replay = await action(runId, "end_turn", firstBody);
  const second = await action(runId, "end_turn", {
    expectedMoves: 1,
    idempotencyKey: `smoke-${runId}-turn-2`,
  });
  step(
    "3. retry-safe actions advance exactly once per new key",
    first.status === 200 && replay.status === 200 && second.status === 200 &&
      first.body?.moves === 1 && replay.body?.moves === 1 && second.body?.moves === 2 &&
      !first.body?.error && !second.body?.error,
    `first(status=${first.status},moves=${first.body?.moves},error=${first.body?.error ?? "-"}) ` +
      `replay(status=${replay.status},moves=${replay.body?.moves}) ` +
      `second(status=${second.status},moves=${second.body?.moves},error=${second.body?.error ?? "-"})`,
  );

  const reads = await Promise.all(
    [0, 1, 2].map(() => jsonFetch(`${BASE}/api/byte/state?runId=${encodeURIComponent(runId)}`)),
  );
  step(
    "4. repeated state reads agree",
    reads.every((r) => r.status === 200) && new Set(reads.map((r) => r.body?.moves ?? -1)).size === 1,
    reads.map((r) => `status=${r.status} moves=${r.body?.moves ?? "-"}`).join(", "),
  );

  const quit = await action(runId, "quit", {
    expectedMoves: 2,
    idempotencyKey: `smoke-${runId}-quit`,
  });
  const finished = quit.body?.finished === true || quit.body?.status === "completed";
  step(
    "5. terminal action completes the run",
    quit.status === 200 && finished,
    `status=${quit.status} finished=${quit.body?.finished} winner=${quit.body?.winner} error=${quit.body?.error ?? "-"}`,
  );

  const after = [];
  for (let i = 0; i < 5; i++) {
    const r = await jsonFetch(`${BASE}/api/byte/state?runId=${encodeURIComponent(runId)}`);
    after.push(r);
    await delay(400);
  }
  step(
    "6. completed run remains readable (5/5 reads)",
    after.every((r) => r.status === 200 && r.body?.finished === true),
    after.map((r) => `status=${r.status} finished=${r.body?.finished}`).join(", "),
  );

  const watch = await textFetch(`${BASE}/watch/${encodeURIComponent(runId)}`);
  const looksHtml = watch.headers.get("content-type")?.includes("text/html") ?? false;
  step(
    "7. /watch/[runId] resolves read-only HTML",
    watch.status === 200 && looksHtml && watch.text.includes("PIR8"),
    `status=${watch.status} contentType=${watch.headers.get("content-type")} error=${watch.error ?? "-"}`,
  );

  const passCount = results.filter((r) => r.ok).length;
  console.log(`\n${passCount}/${results.length} steps passed${failures ? ` — ${failures} FAILURE(S)` : ""}`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error("Smoke crashed:", error);
  process.exit(1);
});
