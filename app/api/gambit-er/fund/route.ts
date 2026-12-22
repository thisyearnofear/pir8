import { fundPlayerKey } from "@/lib/server/erReefSigner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    if (!body?.playerPubkey) {
      return Response.json({ funded: false, error: "missing playerPubkey" }, { status: 400 });
    }
    const result = await fundPlayerKey(String(body.playerPubkey));
    return Response.json(result, { status: result.error ? 502 : 200 });
  } catch (error) {
    return Response.json(
      { funded: false, error: error instanceof Error ? error.message.slice(0, 160) : "unknown" },
      { status: 500 },
    );
  }
}
