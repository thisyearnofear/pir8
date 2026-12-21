import { durations } from '@/lib/motion';

/**
 * 14 STORM-FRONT — the pure half of the storm-arrival sweep.
 *
 * `sample` returns the front's progress 0..1:
 *   0          resting, no storm (or animating suppressed)
 *   (0,1)      the wall is crossing the sea
 *   1          storm settled
 *
 * A newly-confirmed storm first *waits* while a broadside closeup owns the
 * frame; the sweep starts on the first sample after the shot releases, so
 * the front always begins at the top-left margin and never jumps mid-frame.
 * `animate=false` (reduced / tactical / hidden / inactive) snaps straight to
 * the resting state with no sweep and suppresses any pending one.
 */
export function createStormFront(initialStorm: boolean) {
  let last = initialStorm;
  let waiting = false;
  let start: number | null = null;
  return {
    reset(storm: boolean) {
      last = storm;
      waiting = false;
      start = null;
    },
    sample(now: number, storm: boolean, animate: boolean, shot: boolean): number {
      if (!animate || !storm) {
        last = storm;
        waiting = false;
        start = null;
        return storm ? 1 : 0;
      }
      if (!last) {
        last = true;
        waiting = true;
      }
      if (waiting && !shot) {
        start = now;
        waiting = false;
      }
      if (waiting) return 0;
      if (start === null) return 1;
      const p = Math.min(1, Math.max(0, (now - start) / durations.stormFront));
      if (p === 1) start = null;
      return p;
    },
  };
}
