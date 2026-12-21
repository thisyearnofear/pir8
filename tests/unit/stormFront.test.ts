import { createStormFront } from '@/components/chart/stormFront';
import { durations } from '@/lib/motion';

const D = durations.stormFront; // 2400

describe('storm front controller', () => {
  it('mounts into an active storm with no sweep', () => {
    const f = createStormFront(true);
    expect(f.sample(1000, true, true, false)).toBe(1);
  });

  it('mounts into calm and sweeps once when the storm is confirmed', () => {
    const f = createStormFront(false);
    expect(f.sample(1000, false, true, false)).toBe(0);
    expect(f.sample(2000, true, true, false)).toBe(0);
    expect(f.sample(2000 + D / 2, true, true, false)).toBeCloseTo(0.5);
    expect(f.sample(2000 + D, true, true, false)).toBe(1);
    expect(f.sample(2000 + D + 500, true, true, false)).toBe(1);
  });

  it('waits out a broadside shot, then sweeps from zero after release', () => {
    const f = createStormFront(false);
    // storm arrives during the closeup; 3s of shot frames hold at 0
    expect(f.sample(1000, true, true, true)).toBe(0);
    expect(f.sample(2000, true, true, true)).toBe(0);
    expect(f.sample(4000, true, true, true)).toBe(0);
    // release: sweep starts from the release frame, not the confirm time
    expect(f.sample(5000, true, true, false)).toBe(0);
    expect(f.sample(5000 + D / 2, true, true, false)).toBeCloseTo(0.5);
    expect(f.sample(5000 + D, true, true, false)).toBe(1);
  });

  it('clears midway, then a new storm sweeps again', () => {
    const f = createStormFront(false);
    f.sample(1000, true, true, false);
    expect(f.sample(1000 + D / 2, true, true, false)).toBeCloseTo(0.5);
    expect(f.sample(2000, false, true, false)).toBe(0);
    // a later storm is a new event and sweeps afresh
    expect(f.sample(9000, true, true, false)).toBe(0);
    expect(f.sample(9000 + D / 2, true, true, false)).toBeCloseTo(0.5);
  });

  it('reset suppresses replay while hidden or inactive', () => {
    const f = createStormFront(false);
    f.sample(1000, true, true, false); // storm confirmed, sweep armed
    f.reset(true); // remount / hidden — treat as already-seen
    expect(f.sample(2000, true, true, false)).toBe(1);
    f.reset(false);
    expect(f.sample(3000, false, true, false)).toBe(0);
  });

  it('animate=false snaps to rest and suppresses the sweep entirely', () => {
    const f = createStormFront(false);
    // storm arrives while reduced/tactical — straight to settled, no sweep
    expect(f.sample(1000, true, false, false)).toBe(1);
    // switching back to an animated view does not replay a stale front
    expect(f.sample(2000, true, true, false)).toBe(1);
  });

  it('does not replay on repeated identical storm state', () => {
    const f = createStormFront(false);
    f.sample(1000, true, true, false);
    f.sample(1000 + D, true, true, false);
    // same storm, later samples (new duration tick / reselect) stay settled
    expect(f.sample(99999, true, true, false)).toBe(1);
    expect(f.sample(199999, true, true, false)).toBe(1);
  });
});
