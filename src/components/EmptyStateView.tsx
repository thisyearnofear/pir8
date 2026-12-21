"use client";

/**
 * EmptyStateView — the harbor title screen. The living poster is the page;
 * no marketing cards, no fake chart. Set Sail deals the Battle of Blackwater
 * (instant practice inside when no wallet). Every secondary row is a real
 * callback; the harbor menu dialog keeps the rest within reach, and the
 * Captain's Log is the same dialog's reference page.
 */

import {
  Anchor,
  Eye,
  Menu,
  Pause,
  Play,
  ScrollText,
  Trophy,
  Volume2,
  VolumeX,
  Wind,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import CameraControl from "@/components/chart/CameraControl";
import HarborScene from "@/components/harbor/HarborScene";
import { HarborWallet } from "@/components/GameHeader";
import { useResponsiveSafe } from "@/contexts/ResponsiveContext";
import { useSoundEffects } from "@/hooks/useSoundEffects";
import { blackwaterDayNow } from "@/lib/blackwater";

// Wallet-gated and web3-touching: only loads after a wallet connects AND the
// menu is opened — the title screen never pays for them.
const LobbyBrowser = dynamic(() => import("@/components/LobbyBrowser"), {
  ssr: false,
});
const CompetitivePlatform = dynamic(() => import("@/components/CompetitivePlatform"), {
  ssr: false,
});

interface EmptyStateViewProps {
  isConnected: boolean;
  onPracticeMode: () => void;
  /** One-click sail: starts a pirate-difficulty skirmish immediately. */
  onInstantPractice?: () => void;
  onCreateGame: () => void;
  onSpectatorMode: () => void;
  onAIBattle: () => void;
  /** One-click watch: starts a pirate-vs-captain AI duel immediately. */
  onInstantWatch?: () => void;
  /** Deals the Battle of Blackwater in the main game (canonical or daily). */
  onStartBlackwater?: (day?: string) => void;
  onOpenReferral?: () => void;
  onOpenLeaderboard?: () => void;
}

export default function EmptyStateView({
  isConnected,
  onPracticeMode,
  onInstantPractice,
  onCreateGame,
  onSpectatorMode,
  onAIBattle,
  onInstantWatch,
  onStartBlackwater,
  onOpenReferral,
  onOpenLeaderboard,
}: EmptyStateViewProps) {
  const { isMuted, toggleMute } = useSoundEffects();
  const { prefersReducedMotion } = useResponsiveSafe();
  const [menuOpen, setMenuOpen] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [motionPaused, setMotionPaused] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  // The painting pauses while the tab is hidden — same rule as the menu.
  useEffect(() => {
    const onVis = () => {
      document.documentElement.classList.toggle(
        "harbor-hidden",
        document.hidden,
      );
    };
    document.addEventListener("visibilitychange", onVis);
    onVis();
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      document.documentElement.classList.remove("harbor-hidden");
    };
  }, []);

  const openMenu = useCallback((log = false) => {
    setLogOpen(log);
    setMenuOpen(true);
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  const closeMenu = useCallback(() => {
    dialogRef.current?.close();
    setMenuOpen(false);
    setLogOpen(false);
  }, []);

  // Close the menu BEFORE firing another overlay so dialogs never stack.
  const act = useCallback(
    (fn?: () => void) => () => {
      closeMenu();
      fn?.();
    },
    [closeMenu],
  );

  const sail = onStartBlackwater ?? onInstantPractice ?? onPracticeMode;
  const watch = onInstantWatch ?? onAIBattle;
  const dialogOpen = menuOpen;

  return (
    <main
      className={`harbor-root${menuOpen ? " harbor-menu-open" : ""}${
        motionPaused || prefersReducedMotion ? " harbor-paused" : ""
      }`}
    >
      <HarborScene
        paused={motionPaused || menuOpen}
        still={prefersReducedMotion}
      />

      {/* top-right quiet controls: sound, motion, menu */}
      <div className="harbor-topbar">
        <button
          onClick={toggleMute}
          className="harbor-icon-btn"
          aria-label={isMuted ? "Unmute sound" : "Mute sound"}
          aria-pressed={isMuted}
        >
          {isMuted ? <VolumeX size={18} strokeWidth={1.5} /> : <Volume2 size={18} strokeWidth={1.5} />}
        </button>
        {!prefersReducedMotion && (
          <button
            onClick={() => setMotionPaused((p) => !p)}
            className="harbor-icon-btn"
            aria-label={motionPaused ? "Resume harbor motion" : "Pause harbor motion"}
            aria-pressed={motionPaused}
          >
            {motionPaused ? <Play size={18} strokeWidth={1.5} /> : <Pause size={18} strokeWidth={1.5} />}
          </button>
        )}
        <button onClick={() => openMenu(false)} className="harbor-icon-btn harbor-menu-btn">
          <Menu size={18} strokeWidth={1.5} />
          <span>Harbor menu</span>
        </button>
      </div>

      {/* title block — left-aligned on desktop, centred on phones */}
      <header className="harbor-title">
        <img
          src="/assets/sea-rose.svg"
          alt=""
          className="harbor-rose"
          aria-hidden="true"
        />
        <h1 className="harbor-wordmark">PIR8</h1>
        <p className="harbor-subtitle">The Living Treasure Sea</p>
      </header>

      {/* actions — bottom-left on desktop, bottom-centre on phones */}
      <section className="harbor-actions" aria-label="Set sail">
        <button
          onClick={() => sail()}
          aria-label="Set Sail — Battle of Blackwater"
          className="harbor-sail"
        >
          <span className="harbor-sail-main">
            <Anchor size={20} strokeWidth={1.5} />
            Set Sail
          </span>
          <span className="harbor-sail-sub">Battle of Blackwater</span>
        </button>

        <div className="harbor-secondary">
          <button
            onClick={() => (onStartBlackwater ?? sail)(blackwaterDayNow())}
            className="harbor-secondary-btn"
          >
            <Wind size={16} strokeWidth={1.5} />
            Daily Storm
          </button>
          <button onClick={() => watch()} className="harbor-secondary-btn">
            <Eye size={16} strokeWidth={1.5} />
            Watch a Battle
          </button>
        </div>

        <div className="harbor-footer">
          <button onClick={() => openMenu(true)} className="harbor-secondary-btn">
            <ScrollText size={16} strokeWidth={1.5} />
            Captain&apos;s Log
          </button>
          <HarborWallet />
        </div>
      </section>

      {/* Harbor menu / Captain's Log — one native dialog, two pages. */}
      <dialog
        ref={dialogRef}
        className="harbor-dialog"
        aria-labelledby="harbor-menu-title"
        onClose={() => {
          setMenuOpen(false);
          setLogOpen(false);
        }}
      >
        <div className="harbor-dialog-head">
          <h2 id="harbor-menu-title">
            {logOpen ? "Captain's Log" : "Harbor menu"}
          </h2>
          <button
            onClick={closeMenu}
            className="harbor-icon-btn"
            aria-label="Close harbor menu"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        {logOpen ? (
          <div className="harbor-log">
            <section aria-label="Rules">
              <h3>Battle of Blackwater</h3>
              <p>
                Command Tide against Reef. Sink the sloop, then choose where
                to sail. Finish four rounds with the most gold to win.
              </p>
            </section>
            <section aria-label="Blackwater weather">
              <h3>The Blackwater forecast</h3>
              <p>
                Blackwater and Daily Storm use scripted practice weather.
                After the first round, a storm cuts income from 8 to 2 gold
                per port. Weather proof shows the separate devnet request.
              </p>
            </section>
            <section aria-label="Payout">
              <h3>Port or wreck?</h3>
              <p>
                Claim the port for steady income or salvage the wreck for
                10 gold. Reef can intercept either route. Preview a destination
                to see what you could lose before you commit.
              </p>
            </section>
            <nav className="harbor-dialog-nav" aria-label="Log links">
              {onOpenLeaderboard && (
                <button onClick={act(onOpenLeaderboard)} className="harbor-nav-btn">
                  <Trophy size={15} strokeWidth={1.5} /> Leaderboard
                </button>
              )}
              <Link
                href="/proof"
                target="_blank"
                rel="noopener noreferrer"
                className="harbor-nav-btn"
                onClick={closeMenu}
              >
                Weather proof
              </Link>
              <button onClick={() => setLogOpen(false)} className="harbor-nav-btn">
                Back to harbor menu
              </button>
            </nav>
          </div>
        ) : (
          <nav className="harbor-dialog-nav" aria-label="Harbor actions">
            <button onClick={act(onInstantPractice ?? onPracticeMode)} className="harbor-nav-btn">
              Start private skirmish
            </button>
            <button onClick={act(onPracticeMode)} className="harbor-nav-btn">
              Practice settings
            </button>
            <button onClick={act(onAIBattle)} className="harbor-nav-btn">
              Custom AI battle
            </button>
            <button onClick={act(onSpectatorMode)} className="harbor-nav-btn">
              Spectate battles
            </button>
            {onOpenReferral && (
              <button onClick={act(onOpenReferral)} className="harbor-nav-btn">
                Invite a rival
              </button>
            )}
            {onOpenLeaderboard && (
              <button onClick={act(onOpenLeaderboard)} className="harbor-nav-btn">
                Leaderboard
              </button>
            )}
            <Link
              href="/proof"
              target="_blank"
              rel="noopener noreferrer"
              className="harbor-nav-btn"
              onClick={closeMenu}
            >
              Weather proof
            </Link>
            <CameraControl />
          </nav>
        )}

        {dialogOpen && isConnected && !logOpen && (
          <div className="harbor-dialog-lobbies">
            <button onClick={act(onCreateGame)} className="harbor-nav-btn">
              Create an on-chain battle
            </button>
            <LobbyBrowser />
            <CompetitivePlatform
              isConnected={isConnected}
              onJoinDuelQueue={act(onCreateGame)}
              onSpectate={act(onSpectatorMode)}
            />
          </div>
        )}
      </dialog>
    </main>
  );
}
