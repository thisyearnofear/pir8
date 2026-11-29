import {
  applyByteAction,
  createByteRun,
  getByteRun,
  settleAiTurns,
  toByteState,
} from "@/lib/server/byteRuns";
import {
  __resetByteStoreForTests,
  __setBlobsStoreForTests,
  byteStoreBackend,
  cleanupExpiredByteData,
  consumeByteStartAllowance,
  readByteRun,
  saveByteRun,
  updateByteRun,
  type NetlifyBlobsStore,
} from "@/lib/server/byteStore";

process.env.PIR8_BYTE_STORE = "memory";

describe("byteStore (durable Byte run storage)", () => {
  beforeEach(() => {
    process.env.PIR8_BYTE_STORE = "memory";
    delete process.env.PIR8_BYTE_STARTS_PER_HOUR;
    __resetByteStoreForTests();
  });

  test("defaults to the memory backend off-Netlify and documents it", () => {
    expect(byteStoreBackend()).toBe("memory");
  });

  test("runs persist across load/save and completed runs stay readable", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const loaded = await getByteRun(run.runId);
    expect(loaded?.humanKey).toBe(run.humanKey);
    expect(loaded?.gameState.turnNumber).toBe(run.gameState.turnNumber);

    applyByteAction(run, "quit", {});
    await saveByteRun(run);

    const after = await getByteRun(run.runId);
    expect(after?.gameState.gameStatus).toBe("completed");
    expect(toByteState(after!).finished).toBe(true);
  });

  test("updateByteRun owns one read-mutate-write transaction and does not deadlock", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const updated = updateByteRun(run.runId, (loaded) => {
      const result = applyByteAction(loaded, "end_turn", {});
      return { value: result, changed: result.changed };
    });
    const outcome = await Promise.race([
      updated,
      new Promise((resolve) => setTimeout(() => resolve("timeout"), 1500)),
    ]);
    expect(outcome).not.toBe("timeout");
    expect((outcome as { ok?: boolean } | null)?.ok).toBe(true);
    expect((await getByteRun(run.runId))?.moves).toBe(1);
  });

  test("the memory backend simulates Blob JSON round-trips instead of sharing references", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const loaded = await getByteRun(run.runId);
    expect(loaded).not.toBeNull();
    loaded!.seenKeys.add("local-only");
    const reloaded = await getByteRun(run.runId);
    expect(reloaded?.seenKeys.has("local-only")).toBe(false);
  });

  test("actions mutate persisted state: end_turn advances moves", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const before = run.moves;
    const result = applyByteAction(run, "end_turn", {});
    expect(result.ok).toBe(true);
    expect(run.moves).toBe(before + 1);
    await saveByteRun(run);
    expect((await getByteRun(run.runId))?.moves).toBe(before + 1);
  });

  test("idempotencyKey replays are ignored without re-applying", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const first = applyByteAction(run, "end_turn", { idempotencyKey: "k-1" });
    expect(first.ok).toBe(true);
    const movesAfterFirst = run.moves;

    const replay = applyByteAction(run, "end_turn", { idempotencyKey: "k-1" });
    expect(replay.ok).toBe(true);
    expect(replay.changed).toBe(false);
    expect(run.moves).toBe(movesAfterFirst);
  });

  test("an idempotent replay wins even when it carries the original expectedMoves value", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const params = { expectedMoves: 0, idempotencyKey: "retry-key" };
    const first = applyByteAction(run, "end_turn", params);
    expect(first.ok).toBe(true);
    expect(run.moves).toBe(1);

    const replay = applyByteAction(run, "end_turn", params);
    expect(replay.ok).toBe(true);
    expect(replay.changed).toBe(false);
    expect(run.moves).toBe(1);
  });

  test("a validation failure does not burn the idempotency key", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const myShip = run.gameState.players.find((p) => p.publicKey === run.humanKey)?.ships?.[0];
    const bad = applyByteAction(run, "move", { shipId: myShip?.id, idempotencyKey: "k-2" });
    expect(bad.ok).toBe(false);

    const good = applyByteAction(run, "end_turn", { idempotencyKey: "k-2" });
    expect(good.ok).toBe(true);
  });

  test("stale move numbers are rejected legibly", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    const result = applyByteAction(run, "end_turn", { expectedMoves: 999 });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/Stale request/);
  });

  test("serialize/deserialize round-trips seenKeys through JSON", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    applyByteAction(run, "end_turn", { idempotencyKey: "k-a" });
    await saveByteRun(run);
    applyByteAction(run, "end_turn", { idempotencyKey: "k-b" });
    await saveByteRun(run);

    const reloaded = await getByteRun(run.runId);
    expect(reloaded?.seenKeys.has("k-a")).toBe(true);
    expect(reloaded?.seenKeys.has("k-b")).toBe(true);
    expect(reloaded?.seenKeys instanceof Set).toBe(true);
  });

  test("AI turns settle to a readable state after reload", async () => {
    const run = await createByteRun("TestCaptain", "novice");
    applyByteAction(run, "end_turn", {});
    await saveByteRun(run);

    const reloaded = await getByteRun(run.runId);
    settleAiTurns(reloaded!);
    const state = toByteState(reloaded!);
    expect(state.runId).toBe(run.runId);
    expect(typeof state.yourTurn).toBe("boolean");
  });

  test("the Blobs backend uses setJSON and JSON-mode get", async () => {
    const data = new Map<string, unknown>();
    const calls: string[] = [];
    const fake: NetlifyBlobsStore = {
      async get(key, options) {
        calls.push(`get:${key}:${options.type}:${options.consistency}`);
        return data.has(key) ? JSON.parse(JSON.stringify(data.get(key))) : null;
      },
      async setJSON(key, value) {
        calls.push(`setJSON:${key}`);
        data.set(key, JSON.parse(JSON.stringify(value)));
      },
      async list() {
        return { blobs: Array.from(data.keys()).map((key) => ({ key })) };
      },
      async delete(key) {
        data.delete(key);
      },
    };
    __setBlobsStoreForTests(fake);

    const run = await createByteRun("BlobCaptain", "novice");
    await saveByteRun(run);
    const loaded = await readByteRun(run.runId);
    expect(loaded?.runId).toBe(run.runId);
    expect(calls.some((call) => call.startsWith("setJSON:byte-run-"))).toBe(true);
    expect(calls.some((call) => call.includes(":json:strong"))).toBe(true);
  });

  test("Blobs storage failures fail closed instead of masquerading as missing runs", async () => {
    const fake: NetlifyBlobsStore = {
      async get() {
        throw new Error("blob outage");
      },
      async setJSON() {},
      async list() {
        return { blobs: [] };
      },
      async delete() {},
    };
    __setBlobsStoreForTests(fake);
    await expect(readByteRun("byte_missing")).rejects.toThrow("blob outage");
  });

  test("start rate limit blocks after the configured per-hour allowance", async () => {
    process.env.PIR8_BYTE_STARTS_PER_HOUR = "2";
    const first = await consumeByteStartAllowance("203.0.113.10");
    const second = await consumeByteStartAllowance("203.0.113.10");
    const third = await consumeByteStartAllowance("203.0.113.10");
    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  test("cleanup deletes expired runs and rate-limit keys", async () => {
    const run = await createByteRun("CleanupCaptain", "novice");
    await consumeByteStartAllowance("203.0.113.11");
    const future = Date.now() + 31 * 24 * 60 * 60 * 1000;
    const deleted = await cleanupExpiredByteData(future);
    expect(deleted).toBeGreaterThanOrEqual(2);
    expect(await getByteRun(run.runId)).toBeNull();
  });
});
