import { describe, expect, it } from "vitest";
import {
  barsBeatsToSeconds,
  formatBarsBeats,
  isValidBpm,
  isValidTimeSignature,
  quartersPerBar,
  secondsPerBar,
  secondsPerBeat,
  secondsToBarsBeats,
  snapToGrid,
} from "./timing";

const FOUR_FOUR = { numerator: 4, denominator: 4 };
const SIX_EIGHT = { numerator: 6, denominator: 8 };

describe("timing", () => {
  it("computes beat and bar lengths", () => {
    expect(secondsPerBeat(120, FOUR_FOUR)).toBe(0.5);
    expect(secondsPerBar(120, FOUR_FOUR)).toBe(2);
    expect(secondsPerBeat(120, SIX_EIGHT)).toBe(0.25);
    expect(secondsPerBar(120, SIX_EIGHT)).toBe(1.5);
    expect(quartersPerBar({ numerator: 7, denominator: 8 })).toBe(3.5);
  });

  it("converts seconds to bars.beats.sixteenths", () => {
    expect(formatBarsBeats(secondsToBarsBeats(0, 120, FOUR_FOUR))).toBe("1.1.1");
    expect(formatBarsBeats(secondsToBarsBeats(2, 120, FOUR_FOUR))).toBe("2.1.1");
    expect(formatBarsBeats(secondsToBarsBeats(2.5 + 0.125, 120, FOUR_FOUR))).toBe("2.2.2");
    expect(formatBarsBeats(secondsToBarsBeats(1.5, 120, SIX_EIGHT))).toBe("2.1.1");
    expect(secondsToBarsBeats(-1, 120, FOUR_FOUR).bar).toBe(1);
  });

  it("round-trips bars.beats to seconds", () => {
    for (const s of [0, 0.5, 1.75, 3.125, 10]) {
      for (const sig of [FOUR_FOUR, SIX_EIGHT, { numerator: 3, denominator: 4 }]) {
        expect(barsBeatsToSeconds(secondsToBarsBeats(s, 120, sig), 120, sig)).toBeCloseTo(s, 9);
      }
    }
  });

  it("validates tempo and time signature", () => {
    expect(isValidBpm(120)).toBe(true);
    expect(isValidBpm(10)).toBe(false);
    expect(isValidBpm(Infinity)).toBe(false);
    expect(isValidTimeSignature({ numerator: 7, denominator: 8 })).toBe(true);
    expect(isValidTimeSignature({ numerator: 4, denominator: 3 })).toBe(false);
    expect(isValidTimeSignature({ numerator: 0, denominator: 4 })).toBe(false);
  });

  it("snaps to a grid", () => {
    expect(snapToGrid(1.26, 0.5)).toBe(1.5);
    expect(snapToGrid(1.24, 0.5)).toBe(1);
    expect(snapToGrid(1.24, 0)).toBe(1.24);
    expect(snapToGrid(-0.2, 0.5)).toBe(0);
  });
});
