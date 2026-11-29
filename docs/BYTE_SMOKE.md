# Byte API durability — smoke evidence

The Byte practice-skirmish API previously kept runs in server memory
(`globalThis.__pir8ByteRuns`). On the Netlify/serverless deployment, a run
created by `POST /api/byte/start` could 404 on the very next
`GET /api/byte/state` because the next request landed on a different lambda
instance.

## Current implementation

- `src/lib/server/byteStore.ts` — storage abstraction. The production backend
  is **Netlify Blobs** (store `pir8-byte-runs`), using `setJSON()` for writes
  and JSON-mode strong-consistency reads. Off Netlify, local development and
  tests use an explicit in-process backend. On Netlify, Blob initialization or
  operation failures fail closed with 503s rather than silently falling back
  to memory. `PIR8_BYTE_STORE=memory|blobs` overrides selection, and
  `/api/byte/state` responses carry `storageBackend` so production can be
  verified at a glance.
- Full `ByteRun` serialization (game state, moves, timestamps, idempotency
  keys, terminal state, winner). Runs are retained for 30 days by default
  (`PIR8_BYTE_RUN_RETENTION_MS`); expired runs and old rate-limit keys are
  cleaned opportunistically. Completed runs remain readable until retention
  cleanup removes them.
- `GET /api/byte/state` is strictly read-only.
- Retry safety: `idempotencyKey` is checked before `expectedMoves`, so an
  exact retry of a successful action is recognized as a replay even though
  the first attempt advanced the move count. Failed validations roll back the
  idempotency key so a corrected retry can execute.
- Per-run read/mutate/write serialization inside each lambda instance. Across
  instances, clients should still send `expectedMoves`; the per-process lock
  is not a distributed transaction boundary.
- `POST /api/byte/start` is fixed-window rate limited per client IP
  (default 30 starts/hour, `PIR8_BYTE_STARTS_PER_HOUR`). This is abuse
  resistance, not exact distributed accounting.
- `scripts/byteSmoke.mjs` (`pnpm smoke:byte`) proves the public chain against
  any base URL and uses request timeouts so a hung action fails instead of
  blocking forever.

## Smoke command

```bash
node scripts/byteSmoke.mjs https://pir8app.netlify.app
# or: pnpm smoke:byte
```

## Local verification (2026-11-29)

The reworked implementation was verified locally before deployment:

- `pnpm typecheck`, `pnpm lint`, `pnpm check-contract`, and `pnpm build` passed.
- Full Jest suite: 208 passed / 7 skipped / 0 failed.
- `node scripts/byteSmoke.mjs http://localhost:3017` passed 7/7 against a
  local Next.js server using the explicit memory backend.

This proves the route/retry chain locally, but it does **not** prove Netlify
Blobs or cross-instance production durability. Production proof still requires
the post-deploy acceptance run below.

## Baseline evidence (pre-deploy of this fix, 2026-11-29)

Five consecutive runs against production (still on the in-memory build) show
the cross-instance failure exactly as described in the remediation brief:

```text
=== run 1 === FAIL 4. repeated state reads agree / 5. terminal action / 6. completed run readable — 4/7 steps passed
=== run 2 === FAIL 4 / 5 / 6 — 4/7 steps passed
=== run 3 === FAIL 4 / 5 / 6 — 4/7 steps passed
=== run 4 === FAIL 4 / 5 / 6 — 4/7 steps passed
=== run 5 === 7/7 steps passed
```

Failure 4/5 happens when reads/actions land on a different lambda instance
than the one holding the run in memory. Run 5 passed only because all
requests happened to hit the same instance.

## Post-deploy acceptance

Re-run `pnpm smoke:byte` after the fix deploys. Acceptance:

- 10/10 start → state probes succeed, immediate and delayed.
- Retry-safe actions using `idempotencyKey` + `expectedMoves` advance exactly
  once per new key.
- No 404 for existing runs, including after `quit` (completed runs readable
  within the retention window).
- `storageBackend: "blobs"` in production responses.
- `/watch/[runId]` resolves read-only HTML with
  `frame-ancestors https://app.bytearena.fun` (already configured in
  `next.config.js`).

## Local test coverage

`tests/unit/byteStore.test.ts` covers persistence across load/save,
completed-run readability, move advancement, the read/mutate/write lock path,
memory-backend JSON round-trips, idempotent replay with the original
`expectedMoves`, validation failures not burning keys, stale-move rejection,
seenKeys JSON round-trip, AI settle after reload, the Blobs `setJSON`/JSON
read contract, fail-closed storage errors, rate limiting, and cleanup.

`tests/unit/byteRoutes.test.ts` covers the actual route path: start → state →
action without deadlock, combined idempotency/expectedMoves retry behavior,
503 storage failures, and start-endpoint rate limiting.
