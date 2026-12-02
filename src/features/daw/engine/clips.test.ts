import { describe, expect, it } from "vitest";
import { arrangementDuration, clampToSource, clipPlaybackAt, isValidClip, type Clip } from "./clips";

const clip: Clip = { id: "c", sourceId: "s", start: 2, offset: 1, duration: 4 };

describe("clipPlaybackAt", () => {
  it("returns null for clips that are over or not yet reached", () => {
    expect(clipPlaybackAt(clip, 6)).toBeNull();
    expect(clipPlaybackAt(clip, 7)).toBeNull();
    expect(clipPlaybackAt(clip, 1)).toBeNull();
  });

  it("plays from the head when the position is exactly at the clip start", () => {
    expect(clipPlaybackAt(clip, 2)).toEqual({ delay: 0, offset: 1, duration: 4, midClip: false });
  });

  it("plays the remainder from inside the clip", () => {
    expect(clipPlaybackAt(clip, 3.5)).toEqual({ delay: 0, offset: 2.5, duration: 2.5, midClip: true });
  });

  it("delays clips that begin within the lookahead", () => {
    expect(clipPlaybackAt(clip, 1.99, 0.02)).toMatchObject({ offset: 1, duration: 4, midClip: false });
    expect(clipPlaybackAt(clip, 1.99, 0.02)!.delay).toBeCloseTo(0.01, 9);
    expect(clipPlaybackAt(clip, 1.9, 0.02)).toBeNull();
  });
});

describe("clip helpers", () => {
  it("computes arrangement duration", () => {
    expect(arrangementDuration([])).toBe(0);
    expect(arrangementDuration([clip, { ...clip, start: 10, duration: 1 }])).toBe(11);
  });

  it("validates clips", () => {
    expect(isValidClip(clip)).toBe(true);
    expect(isValidClip({ ...clip, duration: 0 })).toBe(false);
    expect(isValidClip({ ...clip, start: Number.NaN })).toBe(false);
    expect(isValidClip({ ...clip, offset: -1 })).toBe(false);
    expect(isValidClip({ ...clip, id: "" })).toBe(false);
  });

  it("clamps to the source length", () => {
    expect(clampToSource(1, 10, 3)).toBe(2);
    expect(clampToSource(4, 10, 3)).toBe(0);
    expect(clampToSource(0, 1, 3)).toBe(1);
  });
});
