/**
 * Musical time math for the DAW engine. Pure functions, no audio APIs.
 *
 * Conventions:
 * - Positions on the timeline are seconds. Audio clips are time based, so a tempo change
 *   moves the grid, never the audio.
 * - Tempo is quarter notes per minute (what every DAW shows as BPM).
 * - A beat is one denominator note: in 6/8 a bar has six eighth-note beats.
 */

export interface TimeSignature {
  numerator: number;
  denominator: number;
}

/** Bars, beats and sixteenths, all 1-based like a DAW display; `ticks` is the 0-based remainder. */
export interface BarsBeats {
  bar: number;
  beat: number;
  sixteenth: number;
  ticks: number;
}

export const MIN_BPM = 20;
export const MAX_BPM = 300;
export const DEFAULT_BPM = 120;
export const DEFAULT_TIME_SIGNATURE: TimeSignature = { numerator: 4, denominator: 4 };
/** Tick resolution of `secondsToBarsBeats`, per quarter note (matches Tone's default PPQ). */
export const PPQ = 192;

const DENOMINATORS = new Set([1, 2, 4, 8, 16, 32]);

export function isValidBpm(bpm: number): boolean {
  return Number.isFinite(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM;
}

export function isValidTimeSignature(sig: TimeSignature): boolean {
  return (
    Number.isInteger(sig.numerator) &&
    sig.numerator >= 1 &&
    sig.numerator <= 32 &&
    DENOMINATORS.has(sig.denominator)
  );
}

export function secondsPerQuarter(bpm: number): number {
  return 60 / bpm;
}

/** Length of one beat (one denominator note). */
export function secondsPerBeat(bpm: number, sig: TimeSignature): number {
  return secondsPerQuarter(bpm) * (4 / sig.denominator);
}

export function secondsPerBar(bpm: number, sig: TimeSignature): number {
  return secondsPerBeat(bpm, sig) * sig.numerator;
}

/** Tone.js expresses a time signature as quarter notes per bar (7/8 -> 3.5). */
export function quartersPerBar(sig: TimeSignature): number {
  return sig.numerator * (4 / sig.denominator);
}

export function secondsToBarsBeats(seconds: number, bpm: number, sig: TimeSignature): BarsBeats {
  const totalTicks = Math.floor((Math.max(0, seconds) / secondsPerQuarter(bpm)) * PPQ + 1e-6);
  const ticksPerBeat = PPQ * (4 / sig.denominator);
  const ticksPerBar = ticksPerBeat * sig.numerator;
  const ticksPerSixteenth = PPQ / 4;

  const bar = Math.floor(totalTicks / ticksPerBar);
  const inBar = totalTicks - bar * ticksPerBar;
  const beat = Math.floor(inBar / ticksPerBeat);
  const inBeat = inBar - beat * ticksPerBeat;
  const sixteenth = Math.floor(inBeat / ticksPerSixteenth);
  const ticks = Math.round(inBeat - sixteenth * ticksPerSixteenth);

  return { bar: bar + 1, beat: beat + 1, sixteenth: sixteenth + 1, ticks };
}

export function barsBeatsToSeconds(
  pos: Pick<BarsBeats, "bar" | "beat"> & Partial<Pick<BarsBeats, "sixteenth" | "ticks">>,
  bpm: number,
  sig: TimeSignature
): number {
  const quarter = secondsPerQuarter(bpm);
  return (
    (pos.bar - 1) * secondsPerBar(bpm, sig) +
    (pos.beat - 1) * secondsPerBeat(bpm, sig) +
    ((pos.sixteenth ?? 1) - 1) * (quarter / 4) +
    ((pos.ticks ?? 0) / PPQ) * quarter
  );
}

/** "bar.beat.sixteenth", the transport display format. */
export function formatBarsBeats(pos: BarsBeats): string {
  return `${pos.bar}.${pos.beat}.${pos.sixteenth}`;
}

/** Snaps a position to the nearest multiple of `grid` seconds (no-op when grid <= 0). */
export function snapToGrid(seconds: number, grid: number): number {
  if (!(grid > 0)) return seconds;
  return Math.max(0, Math.round(seconds / grid) * grid);
}
