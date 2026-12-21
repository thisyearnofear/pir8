'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSafeWallet } from '@/components/SafeWalletProvider';
import { useOnChainActions, usePirateGame } from '@/store/gameStore';
import { SOLANA_CONFIG } from '@/utils/constants';
import { CHAIN_WEATHER_ECONOMY } from '@/lib/engine/weather';
import { Icon } from './ui/Icon';

interface WeatherControlProps {
  gameId: string | number;
}

const normalizeGameId = (gameId: string | number): number | null => {
  const raw = String(gameId).replace(/^onchain_/, '');
  return /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
};

/**
 * VRF weather widget. Requests on-chain weather randomness, polls the
 * per-game WeatherState PDA, and surfaces pending vs fulfilled status.
 * The oracle may take a while (or never answer on a quiet devnet queue),
 * so the pending state is the normal case, not an error.
 */
export default function WeatherControl({ gameId }: WeatherControlProps) {
  const wallet = useSafeWallet();
  const { requestWeather, fetchWeatherState, debugSettleWeather } = useOnChainActions();
  const { gameState } = usePirateGame();
  const [status, setStatus] = useState<{
    pendingSeed: number;
    requestCount: number;
    fulfilledCount: number;
  } | null>(null);
  const [lastRequest, setLastRequest] = useState<{ signature: string; seed: number } | null>(null);
  const [isRequesting, setIsRequesting] = useState(false);
  const [settlingPreset, setSettlingPreset] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True until the first successful read — a failed fetch is "unavailable",
  // not "no weather request", so the button stays disabled rather than lying.
  const [unavailable, setUnavailable] = useState(true);

  const numericId = normalizeGameId(gameId);
  const isDevnet = SOLANA_CONFIG.NETWORK === 'devnet';
  const debugEnabled = isDevnet && process.env['NEXT_PUBLIC_ENABLE_WEATHER_DEBUG'] === 'true';

  // New requests are blocked while weather still has rounds left. The gate
  // only applies once the upgraded program is actually enforcing the new
  // economy (CHAIN_WEATHER_ECONOMY): the legacy deployed program carries a
  // permanent initial Calm that would otherwise hide the button forever.
  // Completed games can never request; unknown state stays disabled.
  const voyage = gameState?.rulesVersion === 2;
  const queued = voyage ? gameState?.queuedWeather : undefined;
  const weatherActive =
    !gameState ||
    gameState.gameStatus === 'completed' ||
    !!queued ||
    ((voyage || CHAIN_WEATHER_ECONOMY) &&
      (gameState.globalWeather?.duration ?? 0) > 0);

  // First local observation of a pending attempt — retry stays disabled for
  // 60s so an impatient click can't double-pay before the oracle had a shot.
  const [pendingSeen, setPendingSeen] = useState<{ key: string; at: number } | null>(null);
  const [retryReady, setRetryReady] = useState(false);

  // Reset stale request/status when the game changes.
  useEffect(() => {
    setLastRequest(null);
    setStatus(null);
    setError(null);
    setUnavailable(true);
    setPendingSeen(null);
    setRetryReady(false);
  }, [numericId]);

  const refresh = useCallback(async () => {
    if (numericId === null) return;
    try {
      const s = await fetchWeatherState(numericId, wallet);
      setStatus(s);
      setUnavailable(false);
    } catch {
      // Read failed — that's unavailable, not "no request".
      setStatus(null);
      setUnavailable(true);
    }
  }, [numericId, wallet, fetchWeatherState]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 10000);
    return () => clearInterval(t);
  }, [refresh]);

  const isPending = status !== null && status.pendingSeed !== 0;
  const pendingKey = isPending ? `${numericId}:${status?.requestCount}` : null;

  useEffect(() => {
    if (!pendingKey) return;
    setPendingSeen((prev) => (prev?.key === pendingKey ? prev : { key: pendingKey, at: Date.now() }));
  }, [pendingKey]);

  useEffect(() => {
    if (!pendingSeen || !pendingKey || pendingSeen.key !== pendingKey) {
      setRetryReady(false);
      return;
    }
    const t = setTimeout(
      () => setRetryReady(true),
      Math.max(0, 60000 - (Date.now() - pendingSeen.at)),
    );
    return () => clearTimeout(t);
  }, [pendingSeen, pendingKey]);

  const handleRequest = async () => {
    if (numericId === null || isRequesting || weatherActive || retryBlocked) return;
    setIsRequesting(true);
    setError(null);
    try {
      const result = await requestWeather(numericId, wallet);
      if (result === null) {
        setError('Weather request failed — is this your game (authority only)?');
      } else {
        setLastRequest(result);
      }
      await refresh();
    } finally {
      setIsRequesting(false);
    }
  };

  const handleDebugSettle = async (preset: 'calm' | 'storm' | 'fog') => {
    if (numericId === null || settlingPreset) return;
    setSettlingPreset(preset);
    setError(null);
    try {
      const ok = await debugSettleWeather(numericId, wallet, preset);
      if (!ok) setError('Dev settle failed — needs a live pending request.');
      await refresh();
    } finally {
      setSettlingPreset(null);
    }
  };

  if (numericId === null) return null;
  const pending = status !== null && status.pendingSeed !== 0;
  const retryBlocked = pending && !retryReady;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--p8-space-1)', marginTop: 'var(--p8-space-1)' }}>
      <div
        className="p8-text-dim"
        style={{ fontSize: 'var(--p8-fs-xs)', fontFamily: 'var(--p8-font-mono)', fontVariantNumeric: 'tabular-nums' }}
      >
        {unavailable && 'Weather account unavailable'}
        {!unavailable && status === null && 'No weather request yet.'}
        {!unavailable && status !== null && !pending && (
          <>Settled ×{status.fulfilledCount} (source unverified) · {status.requestCount} request(s) total</>
        )}
        {!unavailable && pending && !retryReady && (
          <>Pending. Waiting 60s before retry. · request {status.requestCount}</>
        )}
        {!unavailable && pending && retryReady && (
          <>Still pending. Retry replaces this request and costs another fee. · request {status.requestCount}</>
        )}
      </div>
      {queued && (
        <div
          className="p8-text-dim"
          style={{ fontSize: 'var(--p8-fs-xs)', fontFamily: 'var(--p8-font-mono)' }}
        >
          Queued: {queued.type.replace('_', ' ')} ×{queued.duration} round(s) — activates at the next round.
        </div>
      )}
      {isDevnet && lastRequest && (
        <>
          <a
            href={`https://explorer.solana.com/tx/${lastRequest.signature}?cluster=devnet`}
            target="_blank"
            rel="noreferrer"
            className="p8-text-dim"
            style={{ fontSize: 'var(--p8-fs-xs)', fontFamily: 'var(--p8-font-mono)' }}
          >
            Request confirmed · seed {lastRequest.seed} · view on Explorer
          </a>
          <a
            href={`/proof?request=${encodeURIComponent(lastRequest.signature)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="p8-text-dim"
            style={{ fontSize: 'var(--p8-fs-xs)' }}
          >
            Check finalized callback
          </a>
        </>
      )}
      <div style={{ display: 'flex', gap: 'var(--p8-space-1)' }}>
        <button
          onClick={handleRequest}
          disabled={isRequesting || weatherActive || unavailable || retryBlocked}
          className="p8-btn"
          style={{ flex: 1 }}
          title={unavailable
            ? 'Weather account unavailable'
            : queued
              ? 'A forecast is already queued for next round'
            : weatherActive
              ? 'Active weather must expire before a new request'
              : retryBlocked
                ? 'Waiting 60s before retry is allowed'
                : 'Request VRF weather randomness (game authority only)'}
        >
          <Icon name={pending ? 'undo' : 'trade-winds'} size={13} />
          {isRequesting ? 'Requesting…' : pending ? 'Retry weather' : 'Call for wind'}
        </button>
        {debugEnabled && pending && !voyage && (
          <div style={{ display: 'flex', gap: 'calc(2 * var(--p8-u))', alignItems: 'center' }}>
            <span
              className="p8-text-threat"
              style={{ fontSize: 'var(--p8-fs-xs)', fontFamily: 'var(--p8-font-ui)' }}
            >
              DEV ONLY — manual settlement, not oracle:
            </span>
            {(['calm', 'storm', 'fog'] as const).map((preset) => (
              <button
                key={preset}
                onClick={() => handleDebugSettle(preset)}
                disabled={settlingPreset !== null}
                className="p8-btn"
                style={{ minHeight: 'auto', padding: 'calc(4 * var(--p8-u)) calc(6 * var(--p8-u))', textTransform: 'capitalize' }}
                title={`DEV ONLY: settle pending weather as ${preset} without the oracle`}
              >
                {settlingPreset === preset ? '…' : preset}
              </button>
            ))}
          </div>
        )}
      </div>
      {error && (
        <div className="p8-text-threat" style={{ fontSize: 'var(--p8-fs-xs)', fontFamily: 'var(--p8-font-ui)' }} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
