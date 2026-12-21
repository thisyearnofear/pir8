'use client';

/**
 * CameraControl — the shared "Camera mode" select (cinematic / balanced /
 * tactical). One store feeds the harbor menu and the voyage logbook.
 * Under prefers-reduced-motion the tactical overhead view is forced and the
 * select explains itself instead of offering a choice.
 */

import { useResponsiveSafe } from '@/contexts/ResponsiveContext';
import { setCameraMode, useCameraMode, type CameraMode } from '@/lib/voyageCamera';

const OPTIONS: CameraMode[] = ['cinematic', 'balanced', 'tactical'];
const LABELS: Record<CameraMode, string> = {
  cinematic: 'Cinematic',
  balanced: 'Balanced',
  tactical: 'Tactical',
};

export default function CameraControl({ scenario = true }: { scenario?: boolean }) {
  const mode = useCameraMode(scenario);
  const { prefersReducedMotion } = useResponsiveSafe();
  if (prefersReducedMotion) {
    return (
      <label className="camera-control">
        <span className="camera-control-label">Camera mode</span>
        <select value="tactical" disabled aria-label="Camera mode">
          <option value="tactical">Tactical</option>
        </select>
        <span className="camera-control-note">reduced motion</span>
      </label>
    );
  }
  return (
    <label className="camera-control">
      <span className="camera-control-label">Camera mode</span>
      <select
        value={mode}
        onChange={(e) => setCameraMode(e.target.value as CameraMode)}
        aria-label="Camera mode"
      >
        {OPTIONS.map((o) => (
          <option key={o} value={o}>
            {LABELS[o]}
          </option>
        ))}
      </select>
    </label>
  );
}
