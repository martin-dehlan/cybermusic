/**
 * Waveform peaks: min/max per bucket of samples, computed once per decoded source and
 * drawn by the timeline at any zoom. Pure, no audio APIs.
 */

/** Peaks per second of audio. 200/s keeps detail up to ~200 px per second of zoom. */
export const PEAKS_PER_SECOND = 200;

export interface Peaks {
  /** Interleaved [min0, max0, min1, max1, ...] in -1..1. */
  data: Float32Array;
  /** Number of min/max pairs. */
  length: number;
  /** Seconds of audio each pair covers. */
  secondsPerPeak: number;
}

/** Computes peaks from one or more channels (mixed by taking the extreme of all channels). */
export function computePeaks(
  channels: Float32Array[],
  sampleRate: number,
  peaksPerSecond = PEAKS_PER_SECOND
): Peaks {
  const samples = channels[0]?.length ?? 0;
  const bucket = Math.max(1, Math.round(sampleRate / peaksPerSecond));
  const length = Math.ceil(samples / bucket);
  const data = new Float32Array(length * 2);
  for (let p = 0; p < length; p++) {
    let min = 0;
    let max = 0;
    const from = p * bucket;
    const to = Math.min(samples, from + bucket);
    for (const ch of channels) {
      for (let i = from; i < to; i++) {
        const v = ch[i];
        if (v < min) min = v;
        else if (v > max) max = v;
      }
    }
    data[p * 2] = min;
    data[p * 2 + 1] = max;
  }
  return { data, length, secondsPerPeak: bucket / sampleRate };
}

/** Min/max over the source time range [from, to) seconds. */
export function peakRange(peaks: Peaks, from: number, to: number): [number, number] {
  const a = Math.max(0, Math.floor(from / peaks.secondsPerPeak));
  const b = Math.min(peaks.length, Math.max(a + 1, Math.ceil(to / peaks.secondsPerPeak)));
  let min = 0;
  let max = 0;
  for (let p = a; p < b; p++) {
    if (peaks.data[p * 2] < min) min = peaks.data[p * 2];
    if (peaks.data[p * 2 + 1] > max) max = peaks.data[p * 2 + 1];
  }
  return [min, max];
}
