import { redirect } from "next/navigation";

/**
 * /blitz — the standalone Storm Run prototype has been superseded by the
 * Battle of Blackwater inside the main game. Keep the old link alive.
 */
export default function Blitz() {
  redirect("/?voyage=blackwater");
}
