import { describe, expect, it } from "vitest";
import { HOLD_MAX_BACK, HOLD_PULL_S, holdCycleSeconds, holdPose, revSeconds } from "./gravityHold";

const run = (tries: number) =>
  Array.from({ length: Math.ceil(holdCycleSeconds(tries) * 30) }, (_, i) => holdPose(i / 30, tries));

describe("gravityHold", () => {
  for (const tries of [1, 2, 3, 4]) {
    describe(`${tries} ${tries === 1 ? "try" : "tries"}`, () => {
      const samples = run(tries);

      it("starts parked, never passes its furthest point, and is back by the end", () => {
        expect(holdPose(0, tries).back).toBe(0);
        expect(Math.max(...samples.map((p) => p.back))).toBeLessThanOrEqual(HOLD_MAX_BACK + 1e-9);
        const end = holdPose(holdCycleSeconds(tries) - 0.01, tries);
        expect(end.back).toBe(0);
        expect(end.out).toBe(1);
      });

      it("keeps sliding in while the engines rev, then only comes back out", () => {
        const peak = samples.reduce((best, p, i) => (p.back > samples[best].back ? i : best), 0);
        expect(peak / 30).toBeGreaterThan(HOLD_PULL_S);
        for (let i = 1; i < samples.length; i++) {
          if (i <= peak) expect(samples[i].back).toBeGreaterThanOrEqual(samples[i - 1].back - 1e-9);
          else expect(samples[i].back).toBeLessThanOrEqual(samples[i - 1].back + 1e-9);
        }
      });

      it("the engines catch after the tries and run hot at the end of the revving", () => {
        expect(samples.filter((p) => p.phase === "pull").every((p) => p.burn === 0)).toBe(true);
        const caught = holdPose(HOLD_PULL_S + revSeconds(tries) - 0.1, tries);
        expect(caught.burn).toBeGreaterThan(0.95);
        expect(caught.heat).toBeGreaterThan(0.85);
        expect(holdPose(HOLD_PULL_S + revSeconds(tries) + 5, tries).heat).toBe(0);
      });
    });
  }

  it("dies back between tries, and more tries take longer", () => {
    // Between the first and second of three tries.
    expect(holdPose(HOLD_PULL_S + 1.5, 3).burn).toBeLessThan(0.3);
    expect(holdCycleSeconds(1)).toBeLessThan(holdCycleSeconds(4));
  });
});
