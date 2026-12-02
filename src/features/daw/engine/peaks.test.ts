import { describe, expect, it } from "vitest";
import { computePeaks, peakRange } from "./peaks";

describe("peaks", () => {
  it("takes min/max per bucket across channels", () => {
    const l = new Float32Array([0.1, -0.5, 0.2, 0.9, 0, 0]);
    const r = new Float32Array([0.3, 0, -0.8, 0, 0, 0.4]);
    // 2 samples per peak
    const p = computePeaks([l, r], 4, 2);
    expect(p.length).toBe(3);
    expect(p.secondsPerPeak).toBe(0.5);
    expect(Array.from(p.data).map((v) => +v.toFixed(2))).toEqual([-0.5, 0.3, -0.8, 0.9, 0, 0.4]);
  });

  it("handles a trailing partial bucket and empty input", () => {
    expect(computePeaks([new Float32Array(5)], 4, 2).length).toBe(3);
    expect(computePeaks([], 44100).length).toBe(0);
  });

  it("aggregates a time range", () => {
    const p = computePeaks([new Float32Array([0.1, -0.5, 0.2, 0.9, 0, 0])], 4, 2);
    expect(peakRange(p, 0, 1).map((v) => +v.toFixed(2))).toEqual([-0.5, 0.9]);
    expect(peakRange(p, 1, 1.5).map((v) => +v.toFixed(2))).toEqual([0, 0]);
    // A range narrower than one peak still reads that peak.
    expect(peakRange(p, 0.6, 0.7).map((v) => +v.toFixed(2))).toEqual([0, 0.9]);
  });
});
