/**
 * Durable storage for Byte runs.
 *
 * Primary backend: Netlify Blobs (@netlify/blobs), which works inside the
 * Next.js server handler on Netlify and survives across serverless
 * instances, redeployed lambdas, and cold starts. The in-memory backend is
 * only for local development and tests: when the Netlify runtime is present,
 * Blob failures fail closed instead of silently dropping production data
 * into process memory.
 *
 * Selection order (override with PIR8_BYTE_STORE=blobs|memory):
 *   1. explicit PIR8_BYTE_STORE
 *   2. Netlify Blobs when the Netlify runtime is present
 *   3. in-memory fallback off Netlify
 */
import { createHash } from "crypto";
import type { ByteRun } from "@/lib/server/byteRuns";

/** Serializable ByteRun: Sets become sorted arrays so JSON round-trips. */
export interface ByteRunRecord extends Omit<ByteRun, "seenKeys"> {
  seenKeys: string[];
}

export function serializeRun(run: ByteRun): ByteRunRecord {
  return {
    ...run,
    seenKeys: Array.from(run.seenKeys).sort(),
  };
}

export function deserializeRun(record: ByteRunRecord): ByteRun {
  if (!record || typeof record !== "object") {
    throw new Error("Stored Byte run is not an object");
  }
  if (typeof record.runId !== "string" || !record.gameState || typeof record.moves !== "number") {
    throw new Error("Stored Byte run is corrupt or incomplete");
  }
  return {
    ...record,
    seenKeys: new Set(Array.isArray(record.seenKeys) ? record.seenKeys : []),
  };
}

interface KeyValueBackend {
  readonly backend: "blobs" | "memory";
  getJson(key: string): Promise<unknown | null>;
  setJson(key: string, value: unknown): Promise<void>;
  listKeys(prefix: string): Promise<string[]>;
  delete(key: string): Promise<void>;
}

const RUNS_KEY_PREFIX = "byte-run-";
const RATE_KEY_PREFIX = "byte-start-rate-";
const keyFor = (runId: string) => `${RUNS_KEY_PREFIX}${runId}`;

/** Per-process, per-key mutex: serializes read-modify-write inside one lambda. */
const writeLocks = new Map<string, Promise<unknown>>();

export async function withRunLock<T>(runId: string, fn: () => Promise<T>): Promise<T> {
  const previous = writeLocks.get(runId) ?? Promise.resolve();
  const next = previous.then(fn, fn);
  const tracked = next.catch(() => undefined);
  writeLocks.set(runId, tracked);
  void tracked.finally(() => {
    if (writeLocks.get(runId) === tracked) writeLocks.delete(runId);
  });
  return next;
}

export interface NetlifyBlobsStore {
  get(key: string, options: { type: "json"; consistency?: "strong" | "eventual" }): Promise<unknown | null>;
  setJSON(key: string, value: unknown): Promise<unknown>;
  list(options?: { prefix?: string }): Promise<{ blobs?: Array<{ key: string }> }>;
  delete(key: string): Promise<void>;
}

let blobsStore: NetlifyBlobsStore | null = null;
let blobsInit: Promise<NetlifyBlobsStore> | null = null;

async function getBlobsStore(): Promise<NetlifyBlobsStore> {
  if (blobsStore) return blobsStore;
  if (!blobsInit) {
    blobsInit = (async () => {
      try {
        const mod = await import("@netlify/blobs");
        const store = mod.getStore({ name: "pir8-byte-runs", consistency: "strong" });
        blobsStore = store as unknown as NetlifyBlobsStore;
        return blobsStore;
      } catch (error) {
        // Do not poison every future request with one failed initialization,
        // but never fall back to memory when the caller selected blobs.
        blobsInit = null;
        throw error;
      }
    })();
  }
  return blobsInit;
}

function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

const memoryRecords = new Map<string, unknown>();

const memoryBackend: KeyValueBackend = {
  backend: "memory",
  async getJson(key) {
    const value = memoryRecords.get(key);
    return value === undefined ? null : jsonClone(value);
  },
  async setJson(key, value) {
    memoryRecords.set(key, jsonClone(value));
  },
  async listKeys(prefix) {
    return Array.from(memoryRecords.keys()).filter((key) => key.startsWith(prefix));
  },
  async delete(key) {
    memoryRecords.delete(key);
  },
};

const blobsBackend: KeyValueBackend = {
  backend: "blobs",
  async getJson(key) {
    const store = await getBlobsStore();
    return store.get(key, { type: "json", consistency: "strong" });
  },
  async setJson(key, value) {
    const store = await getBlobsStore();
    await store.setJSON(key, value);
  },
  async listKeys(prefix) {
    const store = await getBlobsStore();
    const result = await store.list({ prefix });
    return (result.blobs || []).map((blob) => blob.key);
  },
  async delete(key) {
    const store = await getBlobsStore();
    await store.delete(key);
  },
};

let activeBackend: KeyValueBackend | null = null;

function resolveBackend(): KeyValueBackend {
  if (activeBackend) return activeBackend;
  const forced = process.env['PIR8_BYTE_STORE'];
  if (forced === "memory") {
    activeBackend = memoryBackend;
  } else if (forced === "blobs") {
    activeBackend = blobsBackend;
  } else {
    activeBackend =
      (process.env['NETLIFY_BLOBS_CONTEXT'] || process.env['NETLIFY'])
        ? blobsBackend
        : memoryBackend;
  }
  return activeBackend;
}

/** Which backend a fresh read would hit. Surfaced by /api/byte/state for ops. */
export function byteStoreBackend(): "blobs" | "memory" {
  return resolveBackend().backend;
}

/** Load a raw run record. Returns null only when the key does not exist. */
export async function loadByteRunRecord(runId: string): Promise<ByteRunRecord | null> {
  const raw = await resolveBackend().getJson(keyFor(runId));
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`Stored Byte run "${runId}" is not JSON object data`);
  }
  return raw as ByteRunRecord;
}

async function writeByteRunRecord(run: ByteRun): Promise<void> {
  await resolveBackend().setJson(keyFor(run.runId), serializeRun(run));
}

/**
 * Persist a run without taking a lock. Use updateByteRun for mutations of an
 * existing run; this low-level write is safe for a newly-created unique run
 * and for tests.
 */
export async function saveByteRun(run: ByteRun): Promise<void> {
  await writeByteRunRecord(run);
}

/** Read a run as a mutable in-memory ByteRun, or null when unknown. */
export async function readByteRun(runId: string): Promise<ByteRun | null> {
  const record = await loadByteRunRecord(runId);
  return record ? deserializeRun(record) : null;
}

/**
 * Serialize one full read-mutate-write transaction for a run in this process.
 * The lock is deliberately held across the write; saveByteRun itself does not
 * lock, so this helper cannot deadlock against itself.
 */
export async function updateByteRun<T>(
  runId: string,
  update: (run: ByteRun) => Promise<{ value: T; changed: boolean }> | { value: T; changed: boolean },
): Promise<T | null> {
  return withRunLock(runId, async () => {
    const run = await readByteRun(runId);
    if (!run) return null;
    const outcome = await update(run);
    if (outcome.changed) await writeByteRunRecord(run);
    return outcome.value;
  });
}

const START_RATE_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_STARTS_PER_HOUR = 30;

function startsPerHour(): number {
  const parsed = Number(process.env['PIR8_BYTE_STARTS_PER_HOUR']);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_STARTS_PER_HOUR;
}

function rateLimitSubject(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 24);
}

export interface ByteStartRateResult {
  allowed: boolean;
  retryAfterSeconds: number;
  limit: number;
}

/**
 * Best-effort fixed-window start limiter. It is durable when the run store is
 * durable, and approximate across concurrent lambda instances; its purpose is
 * abuse resistance, not exact accounting.
 */
export async function consumeByteStartAllowance(ip: string): Promise<ByteStartRateResult> {
  const now = Date.now();
  const windowStart = Math.floor(now / START_RATE_WINDOW_MS) * START_RATE_WINDOW_MS;
  const limit = startsPerHour();
  const retryAfterSeconds = Math.max(1, Math.ceil((windowStart + START_RATE_WINDOW_MS - now) / 1000));
  const key = `${RATE_KEY_PREFIX}${windowStart}-${rateLimitSubject(ip)}`;

  return withRunLock(key, async () => {
    const raw = await resolveBackend().getJson(key);
    const count =
      raw && typeof raw === "object" && typeof (raw as { count?: unknown }).count === "number"
        ? (raw as { count: number }).count
        : 0;
    if (count >= limit) {
      return { allowed: false, retryAfterSeconds, limit };
    }
    await resolveBackend().setJson(key, { count: count + 1, windowStart, updatedAt: now });
    return { allowed: true, retryAfterSeconds: 0, limit };
  });
}

const DEFAULT_RUN_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const RATE_KEY_RETENTION_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

function runRetentionMs(): number {
  const parsed = Number(process.env['PIR8_BYTE_RUN_RETENTION_MS']);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_RUN_RETENTION_MS;
}

function createdAtFromRunKey(key: string): number | null {
  const match = /^byte-run-byte_([a-z0-9]+)_/.exec(key);
  if (!match) return null;
  const createdAt = parseInt(match[1]!, 36);
  return Number.isFinite(createdAt) ? createdAt : null;
}

function windowStartFromRateKey(key: string): number | null {
  const match = /^byte-start-rate-(\d+)-/.exec(key);
  if (!match) return null;
  const windowStart = Number(match[1]);
  return Number.isFinite(windowStart) ? windowStart : null;
}

/** Delete expired run and rate-limit keys. Returns the number of keys deleted. */
export async function cleanupExpiredByteData(now = Date.now()): Promise<number> {
  const backend = resolveBackend();
  let deleted = 0;
  const retentionMs = runRetentionMs();

  if (retentionMs > 0) {
    const runCutoff = now - retentionMs;
    for (const key of await backend.listKeys(RUNS_KEY_PREFIX)) {
      const createdAt = createdAtFromRunKey(key);
      if (createdAt !== null && createdAt < runCutoff) {
        await backend.delete(key);
        deleted += 1;
      }
    }
  }

  const rateCutoff = now - RATE_KEY_RETENTION_MS;
  for (const key of await backend.listKeys(RATE_KEY_PREFIX)) {
    const windowStart = windowStartFromRateKey(key);
    if (windowStart !== null && windowStart < rateCutoff) {
      await backend.delete(key);
      deleted += 1;
    }
  }

  return deleted;
}

let lastCleanupAt = 0;

/** Opportunistic cleanup, bounded to one pass per process per hour. */
export async function maybeCleanupExpiredByteData(): Promise<number> {
  const now = Date.now();
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return 0;
  lastCleanupAt = now;
  try {
    return await cleanupExpiredByteData(now);
  } catch (error) {
    console.error("[pir8][byteStore] cleanup failed", error);
    return 0;
  }
}

/** Test-only: reset the in-process backend, memoized selection, locks, and cleanup state. */
export function __resetByteStoreForTests(): void {
  memoryRecords.clear();
  activeBackend = null;
  blobsStore = null;
  blobsInit = null;
  writeLocks.clear();
  lastCleanupAt = 0;
}

/** Test-only: inject a fake Blobs store so the JSON API contract is verified. */
export function __setBlobsStoreForTests(store: NetlifyBlobsStore): void {
  blobsStore = store;
  blobsInit = Promise.resolve(store);
  activeBackend = blobsBackend;
}
