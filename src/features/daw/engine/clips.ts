/**
 * Clip model and the scheduling math for playing clips from any transport position.
 * Pure functions, no audio APIs.
 */

/** A region of an audio source placed on a track. All values are seconds. */
export interface Clip {
  id: string;
  /** Key of the decoded audio buffer this clip plays (see AudioEngine.loadSource). */
  sourceId: string;
  /** Timeline position where the clip begins. */
  start: number;
  /** Where in the source the clip begins (trimmed head). */
  offset: number;
  /** How much of the source the clip plays. */
  duration: number;
}

/** What to play for a clip when playback (re)starts at some transport position. */
export interface ClipPlayback {
  /** Seconds after the (re)start time at which the clip sounds. */
  delay: number;
  /** Position inside the source to start from. */
  offset: number;
  /** Seconds to play. */
  duration: number;
  /** True when playback begins inside the clip rather than at its head. */
  midClip: boolean;
}

export function clipEnd(clip: Clip): number {
  return clip.start + clip.duration;
}

export function isValidClip(clip: Clip): boolean {
  return (
    clip.id.length > 0 &&
    clip.sourceId.length > 0 &&
    Number.isFinite(clip.start) &&
    Number.isFinite(clip.offset) &&
    Number.isFinite(clip.duration) &&
    clip.start >= 0 &&
    clip.offset >= 0 &&
    clip.duration > 0
  );
}

/** End of the last clip, i.e. the length of the arrangement. */
export function arrangementDuration(clips: Iterable<Clip>): number {
  let end = 0;
  for (const clip of clips) end = Math.max(end, clipEnd(clip));
  return end;
}

/**
 * Plan for a clip when the transport (re)starts at `position`.
 *
 * Returns null when the clip is over, or when it begins later than `lookahead` seconds
 * from `position` (a transport event plays it then). Clips that begin within the
 * lookahead get a delay, so a restart that lands a hair before a clip boundary
 * (tick rounding) still plays the clip exactly once at its head.
 */
export function clipPlaybackAt(clip: Clip, position: number, lookahead = 0): ClipPlayback | null {
  if (position >= clipEnd(clip)) return null;
  if (clip.start > position + lookahead) return null;
  const into = Math.max(0, position - clip.start);
  return {
    delay: Math.max(0, clip.start - position),
    offset: clip.offset + into,
    duration: clip.duration - into,
    midClip: into > 0,
  };
}

/** Clamps a playback duration so it never reads past the end of the source buffer. */
export function clampToSource(offset: number, duration: number, sourceDuration: number): number {
  return Math.max(0, Math.min(duration, sourceDuration - offset));
}
