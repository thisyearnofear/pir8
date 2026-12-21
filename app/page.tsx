/**
 * Main Page Component - PIR8 Battle Arena
 */

"use client";

import { Suspense } from "react";
import GameShell from "@/components/GameShell";

export default function Home() {
  return (
    <Suspense fallback={null}>
      <GameShell />
    </Suspense>
  );
}
