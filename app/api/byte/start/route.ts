import { actionJson } from "@/lib/actionsCors";
import { createByteRun, toByteState, type ByteDifficulty } from "@/lib/server/byteRuns";
import {
  byteStoreBackend,
  consumeByteStartAllowance,
  maybeCleanupExpiredByteData,
} from "@/lib/server/byteStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const DIFFS: ByteDifficulty[] = ["novice", "pirate", "captain", "admiral"];

function requestIp(request: Request): string {
  const netlifyIp = request.headers.get("x-nf-client-connection-ip");
  if (netlifyIp) return netlifyIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded;
  return request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: Request) {
  try {
    let body: { agentName?: string; difficulty?: string; callsign?: string } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      body = {};
    }

    const rate = await consumeByteStartAllowance(requestIp(request));
    if (!rate.allowed) {
      return actionJson(
        {
          error: `Byte start rate limit reached (${rate.limit}/hour for this client). Retry later or reuse an active run.`,
          status: "error",
          retryAfterSeconds: rate.retryAfterSeconds,
        },
        { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds) } },
      );
    }

    const agentName =
      (body.agentName || body.callsign || "ByteAgent").toString().slice(0, 32) || "ByteAgent";
    const difficulty: ByteDifficulty = DIFFS.includes(body.difficulty as ByteDifficulty)
      ? (body.difficulty as ByteDifficulty)
      : "pirate";
    const run = await createByteRun(agentName, difficulty);
    await maybeCleanupExpiredByteData();
    return actionJson({ ...toByteState(run), storageBackend: byteStoreBackend() });
  } catch (error) {
    console.error("[pir8][byte] start storage failure", error);
    return actionJson(
      { error: "Byte run storage is unavailable. Retry shortly.", status: "error" },
      { status: 503 },
    );
  }
}

export function OPTIONS() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}
