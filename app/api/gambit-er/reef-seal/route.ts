import { sealReefOrders } from "@/lib/server/erReefSigner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body?.sessionId || !body?.playerPubkey || !body?.round || !body?.stateSnapshot) {
      return Response.json({ sealed: false, error: "missing fields" }, { status: 400 });
    }
    const result = await sealReefOrders({
      sessionId: String(body.sessionId),
      playerPubkey: String(body.playerPubkey),
      round: Number(body.round),
      stateSnapshot: body.stateSnapshot,
    });
    return Response.json(result, { status: result.sealed ? 200 : 502 });
  } catch (error) {
    return Response.json(
      { sealed: false, error: error instanceof Error ? error.message.slice(0, 160) : "unknown" },
      { status: 500 },
    );
  }
}
