import { POST as actionPOST } from "../../app/api/byte/action/route";
import { POST as startPOST } from "../../app/api/byte/start/route";
import { GET as stateGET } from "../../app/api/byte/state/route";
import {
  __resetByteStoreForTests,
  __setBlobsStoreForTests,
  type NetlifyBlobsStore,
} from "@/lib/server/byteStore";

process.env.PIR8_BYTE_STORE = "memory";

function jsonRequest(url: string, body?: unknown): Request {
  return new Request(url, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.20" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function withTimeout<T>(promise: Promise<T>, ms = 1500): Promise<T | "timeout"> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

describe("Byte API routes", () => {
  beforeEach(() => {
    process.env.PIR8_BYTE_STORE = "memory";
    delete process.env.PIR8_BYTE_STARTS_PER_HOUR;
    __resetByteStoreForTests();
  });

  test("start -> state -> action completes without the lock deadlock", async () => {
    const startResponse = await startPOST(jsonRequest("http://localhost/api/byte/start", {}));
    expect(startResponse.status).toBe(200);
    const start = await startResponse.json();
    expect(start.runId).toBeTruthy();

    const stateResponse = await stateGET(new Request(`http://localhost/api/byte/state?runId=${start.runId}`));
    expect(stateResponse.status).toBe(200);

    const actionResponsePromise = actionPOST(jsonRequest("http://localhost/api/byte/action", {
      runId: start.runId,
      action: "end_turn",
      expectedMoves: 0,
      idempotencyKey: "route-turn-1",
    }));
    const actionResponse = await withTimeout(actionResponsePromise);
    expect(actionResponse).not.toBe("timeout");
    expect((actionResponse as Response).status).toBe(200);
    const actionBody = await (actionResponse as Response).json();
    expect(actionBody.error).toBeUndefined();
    expect(actionBody.moves).toBe(1);
  });

  test("route retry using idempotencyKey plus original expectedMoves is a replay, not stale", async () => {
    const startResponse = await startPOST(jsonRequest("http://localhost/api/byte/start", {}));
    const start = await startResponse.json();
    const payload = {
      runId: start.runId,
      action: "end_turn",
      expectedMoves: 0,
      idempotencyKey: "route-retry-key",
    };

    const first = await actionPOST(jsonRequest("http://localhost/api/byte/action", payload));
    const replay = await actionPOST(jsonRequest("http://localhost/api/byte/action", payload));
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    const firstBody = await first.json();
    const replayBody = await replay.json();
    expect(firstBody.moves).toBe(1);
    expect(replayBody.moves).toBe(1);
    expect(replayBody.error).toBeUndefined();
  });

  test("state storage failures are a 503, not a misleading missing-run 404", async () => {
    const failingStore: NetlifyBlobsStore = {
      async get() {
        throw new Error("blob outage");
      },
      async setJSON() {},
      async list() {
        return { blobs: [] };
      },
      async delete() {},
    };
    __setBlobsStoreForTests(failingStore);

    const response = await stateGET(new Request("http://localhost/api/byte/state?runId=byte_missing"));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.error).toMatch(/storage is unavailable/i);
  });

  test("start endpoint applies the fixed-window client rate limit", async () => {
    process.env.PIR8_BYTE_STARTS_PER_HOUR = "1";
    const first = await startPOST(jsonRequest("http://localhost/api/byte/start", {}));
    const second = await startPOST(jsonRequest("http://localhost/api/byte/start", {}));
    expect(first.status).toBe(200);
    expect(second.status).toBe(429);
    expect(second.headers.get("Retry-After")).toBeTruthy();
  });
});
