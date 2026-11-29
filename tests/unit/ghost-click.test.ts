/**
 * Ghost-click guard regression (round-3 playtest: mobile ship taps opened
 * the orders panel, then the browser's synthesized ghost click landed on the
 * fresh backdrop and instantly closed it — selection worked, orders never
 * stayed open, and mobile players were soft-locked out of every action).
 */
import { noteTouchEnd, wasRecentTouchEnd } from "@/hooks/useMobileOptimized";

describe("wasRecentTouchEnd ghost-click guard", () => {
  test("clicks pass through when no touch has happened", () => {
    jest.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      // lastTouchEndAt starts at module load (0) — long lapsed.
      expect(wasRecentTouchEnd()).toBe(false);
    } finally {
      (Date.now as jest.Mock).mockRestore();
    }
  });

  test("a touchend arms the guard, then it lapses", () => {
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(2_000_000);
    try {
      noteTouchEnd(); // what onTouchEnd records on every real tap
      expect(wasRecentTouchEnd()).toBe(true);
      expect(wasRecentTouchEnd(600)).toBe(true);

      // 10s later a real backdrop tap must still close the panel.
      nowSpy.mockReturnValue(2_010_000);
      expect(wasRecentTouchEnd()).toBe(false);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
