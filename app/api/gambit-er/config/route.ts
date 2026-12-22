import { reefPublicKey } from "@/lib/server/erReefSigner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Public configuration for the ER practice integration: reef's public key.
 * The browser treats a null here as ER-unavailable and plays locally. */
export async function GET() {
  return Response.json({ reefPublicKey: reefPublicKey() });
}
