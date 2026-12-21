"use client";

import { useEffect, useState } from "react";

/**
 * Boot splash: server-rendered static HTML paints instantly on first load,
 * before any JS downloads. Because it is a client component it is still part
 * of the prerendered HTML — but React owns the node, so hydration can remove
 * it through state instead of an imperative DOM removal. (The previous
 * imperative removal left React's tree pointing at a detached node, and any
 * later client navigation crashed insertBefore/removeChild reconciliation.)
 */
export function BootSplash() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // First paint after hydration is ours — the static splash can stand down.
    setMounted(true);
  }, []);

  if (mounted) return null;

  return (
    <div
      id="pir8-boot"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "12px",
        background: "#0b1418",
        color: "#e8dfc8",
        fontFamily: "Georgia, serif",
        letterSpacing: "0.3em",
      }}
    >
      <div style={{ fontSize: "28px" }}>PIR8</div>
      <div style={{ fontSize: "11px", color: "#9a7b3f" }}>
        SETTING SAIL…
      </div>
    </div>
  );
}
