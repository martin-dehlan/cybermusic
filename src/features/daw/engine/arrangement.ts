/**
 * Clip editing: move, trim, split, snap. Pure functions over `Clip`; every result keeps the
 * clip inside its source audio and at least MIN_CLIP_SECONDS long.
 */
import { clipEnd, type Clip } from "./clips";
import { secondsPerBar, secondsPerBeat, secondsPerQuarter, type TimeSignature } from "./timing";

export const MIN_CLIP_SECONDS = 0.01;

export type SnapMode = "off" | "bar" | "beat" | "1/8" | "1/16";
export const SNAP_MODES: SnapMode[] = ["off", "bar", "beat", "1/8", "1/16"];

/** Grid size in seconds for a snap mode (0 = no snapping). */
export function gridSeconds(mode: SnapMode, bpm: number, sig: TimeSignature): number {
  switch (mode) {
    case "bar":
      return secondsPerBar(bpm, sig);
    case "beat":
      return secondsPerBeat(bpm, sig);
    case "1/8":
      return secondsPerQuarter(bpm) / 2;
    case "1/16":
      return secondsPerQuarter(bpm) / 4;
    default:
      return 0;
  }
}

/** Snaps to the nearest grid line (no-op for grid <= 0); never below 0. */
export function snap(seconds: number, grid: number): number {
  const s = grid > 0 ? Math.round(seconds / grid) * grid : seconds;
  return Math.max(0, s);
}

/** Moves a clip so it begins at `start` (clamped at 0). */
export function moveClip(clip: Clip, start: number): Clip {
  return { ...clip, start: Math.max(0, start) };
}

/**
 * Moves the clip's left edge to `newStart`, revealing or hiding the head of the audio.
 * The right edge stays put.
 */
export function trimClipStart(clip: Clip, newStart: number): Clip {
  const end = clipEnd(clip);
  // Can't reveal audio before the source begins, nor go below timeline 0.
  const earliest = Math.max(0, clip.start - clip.offset);
  const latest = end - MIN_CLIP_SECONDS;
  const start = Math.min(latest, Math.max(earliest, newStart));
  const delta = start - clip.start;
  return { ...clip, start, offset: clip.offset + delta, duration: clip.duration - delta };
}

/** Moves the clip's right edge to `newEnd`, never past the end of the source audio. */
export function trimClipEnd(clip: Clip, newEnd: number, sourceDuration: number): Clip {
  const maxDuration = Math.max(MIN_CLIP_SECONDS, sourceDuration - clip.offset);
  const duration = Math.min(maxDuration, Math.max(MIN_CLIP_SECONDS, newEnd - clip.start));
  return { ...clip, duration };
}

/**
 * Splits a clip at timeline position `at`. Returns null when `at` is not strictly inside
 * the clip (with room for two clips of at least MIN_CLIP_SECONDS).
 */
export function splitClip(clip: Clip, at: number, rightId: string): [Clip, Clip] | null {
  const end = clipEnd(clip);
  if (at <= clip.start + MIN_CLIP_SECONDS || at >= end - MIN_CLIP_SECONDS) return null;
  const leftDuration = at - clip.start;
  return [
    { ...clip, duration: leftDuration },
    { ...clip, id: rightId, start: at, offset: clip.offset + leftDuration, duration: end - at },
  ];
}

/** Clips sorted by start, for stable rendering and hit testing. */
export function sortClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}
