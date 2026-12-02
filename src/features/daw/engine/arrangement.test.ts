import { describe, expect, it } from "vitest";
import {
  gridSeconds,
  MIN_CLIP_SECONDS,
  moveClip,
  snap,
  sortClips,
  splitClip,
  trimClipEnd,
  trimClipStart,
} from "./arrangement";
import type { Clip } from "./clips";

const clip: Clip = { id: "c", sourceId: "s", start: 4, offset: 1, duration: 3 };
const FOUR_FOUR = { numerator: 4, denominator: 4 };

describe("snapping", () => {
  it("computes grid sizes", () => {
    expect(gridSeconds("bar", 120, FOUR_FOUR)).toBe(2);
    expect(gridSeconds("beat", 120, FOUR_FOUR)).toBe(0.5);
    expect(gridSeconds("beat", 120, { numerator: 6, denominator: 8 })).toBe(0.25);
    expect(gridSeconds("1/8", 120, FOUR_FOUR)).toBe(0.25);
    expect(gridSeconds("1/16", 120, FOUR_FOUR)).toBe(0.125);
    expect(gridSeconds("off", 120, FOUR_FOUR)).toBe(0);
  });

  it("snaps to the nearest line and never below zero", () => {
    expect(snap(1.3, 0.5)).toBe(1.5);
    expect(snap(1.2, 0.5)).toBe(1);
    expect(snap(1.234, 0)).toBe(1.234);
    expect(snap(-0.4, 0.5)).toBe(0);
    expect(snap(-3, 0)).toBe(0);
  });
});

describe("clip edits", () => {
  it("moves without going below zero", () => {
    expect(moveClip(clip, 10)).toMatchObject({ start: 10, offset: 1, duration: 3 });
    expect(moveClip(clip, -2).start).toBe(0);
  });

  it("trims the head while keeping the right edge", () => {
    expect(trimClipStart(clip, 5)).toMatchObject({ start: 5, offset: 2, duration: 2 });
    // Reveal up to the start of the source (offset 1 -> 0).
    expect(trimClipStart(clip, 0)).toMatchObject({ start: 3, offset: 0, duration: 4 });
    // Not past the right edge.
    const t = trimClipStart(clip, 100);
    expect(t.duration).toBeCloseTo(MIN_CLIP_SECONDS, 9);
    expect(t.start + t.duration).toBeCloseTo(7, 9);
  });

  it("does not trim the head below timeline zero", () => {
    const early: Clip = { ...clip, start: 0.5, offset: 2 };
    expect(trimClipStart(early, -5)).toMatchObject({ start: 0, offset: 1.5, duration: 3.5 });
  });

  it("trims the tail within the source", () => {
    expect(trimClipEnd(clip, 6, 10).duration).toBe(2);
    expect(trimClipEnd(clip, 100, 10).duration).toBe(9); // source 10s, offset 1
    expect(trimClipEnd(clip, 0, 10).duration).toBe(MIN_CLIP_SECONDS);
  });

  it("splits into two clips that play the same audio back to back", () => {
    const parts = splitClip(clip, 5.5, "c2");
    expect(parts).toEqual([
      { id: "c", sourceId: "s", start: 4, offset: 1, duration: 1.5 },
      { id: "c2", sourceId: "s", start: 5.5, offset: 2.5, duration: 1.5 },
    ]);
  });

  it("refuses to split at or outside the edges", () => {
    expect(splitClip(clip, 4, "x")).toBeNull();
    expect(splitClip(clip, 7, "x")).toBeNull();
    expect(splitClip(clip, 9, "x")).toBeNull();
  });

  it("sorts by start", () => {
    const b = { ...clip, id: "b", start: 1 };
    expect(sortClips([clip, b]).map((c) => c.id)).toEqual(["b", "c"]);
  });
});
