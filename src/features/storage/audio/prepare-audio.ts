import { AUDIO_RULES, UPLOAD_KINDS, baseMime, uploadProblem } from "../schemas";

/** What the browser needs to check and compress audio. Injected so tests can fake it. */
export interface AudioDeps {
  /** Decode to PCM; throws when the bytes are not audio the browser can read. */
  decode(bytes: ArrayBuffer): Promise<AudioBuffer>;
  /** Whether this browser can encode Opus (WebCodecs). */
  canEncodeOpus(buffer: AudioBuffer): Promise<boolean>;
  /** Encode to Opus in a WebM container. */
  encodeOpusWebm(buffer: AudioBuffer, bitrate: number): Promise<Blob>;
}

export interface PreparedAudio {
  blob: Blob;
  durationSeconds: number;
  /** True when the returned blob is our Opus/WebM encode, false when it is the original. */
  compressed: boolean;
}

export class AudioRejected extends Error {}

const OPUS_CONTAINERS = ["audio/webm", "audio/ogg"];
const fmtMin = (s: number) => `${Math.round(s / 60)} min`;

/**
 * Validate an audio file and compress it to Opus/WebM before upload (#24):
 * type, decodability, duration and size are checked here; the signed upload URL
 * enforces type and size again on Pinata's side.
 */
export async function prepareAudio(file: Blob, deps: AudioDeps = browserAudioDeps()): Promise<PreparedAudio> {
  const mime = baseMime(file.type);
  if (!(UPLOAD_KINDS.audio.mimeTypes as readonly string[]).includes(mime))
    throw new AudioRejected(`Unsupported audio type: ${file.type || "unknown"}`);
  if (file.size === 0) throw new AudioRejected("File is empty");
  if (file.size > AUDIO_RULES.maxInputBytes) throw new AudioRejected("File too large to process");

  let buffer: AudioBuffer;
  try {
    buffer = await deps.decode(await file.arrayBuffer());
  } catch {
    throw new AudioRejected("Could not read this audio file");
  }
  const durationSeconds = buffer.duration;
  if (!(durationSeconds > 0)) throw new AudioRejected("Audio is empty");
  if (durationSeconds > AUDIO_RULES.maxDurationSeconds)
    throw new AudioRejected(`Audio too long (max ${fmtMin(AUDIO_RULES.maxDurationSeconds)})`);

  const bitrate = (file.size * 8) / durationSeconds;
  const alreadySmall = OPUS_CONTAINERS.includes(mime) && bitrate <= AUDIO_RULES.keepBitrate;

  let out: PreparedAudio = { blob: file, durationSeconds, compressed: false };
  if (!alreadySmall && (await deps.canEncodeOpus(buffer).catch(() => false))) {
    try {
      const encoded = await deps.encodeOpusWebm(buffer, AUDIO_RULES.targetBitrate);
      if (encoded.size > 0 && encoded.size < file.size) out = { blob: encoded, durationSeconds, compressed: true };
    } catch (err) {
      // Encoder trouble (odd channel count, codec glitch): fall back to the original if it fits.
      console.warn("[storage] Opus encode failed, uploading the original", err);
    }
  }

  const problem = uploadProblem("audio", out.blob.type, out.blob.size);
  if (problem)
    throw new AudioRejected(
      out.compressed || alreadySmall ? problem : `${problem}. This browser cannot compress audio; try a shorter file.`
    );
  return out;
}

/** Real browser implementation: Web Audio decode, WebCodecs + Mediabunny encode (loaded on demand). */
export function browserAudioDeps(): AudioDeps {
  const OPUS_RATE = 48_000; // Opus runs at 48 kHz; decoding at that rate resamples for free.
  return {
    async decode(bytes) {
      const ctx = new OfflineAudioContext(1, 1, OPUS_RATE);
      return ctx.decodeAudioData(bytes);
    },
    async canEncodeOpus(buffer) {
      if (typeof AudioEncoder === "undefined") return false;
      const { canEncodeAudio } = await import("mediabunny");
      return canEncodeAudio("opus", {
        numberOfChannels: Math.min(buffer.numberOfChannels, 2),
        sampleRate: buffer.sampleRate,
      });
    },
    async encodeOpusWebm(buffer, bitrate) {
      const { Output, WebMOutputFormat, BufferTarget, AudioBufferSource, Quality } = await import("mediabunny");
      const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
      const source = new AudioBufferSource({ codec: "opus", quality: new Quality({ bitrate }) });
      output.addAudioTrack(source);
      await output.start();
      await source.add(buffer);
      await output.finalize();
      const data = output.target.buffer;
      if (!data) throw new Error("Encoder produced no data");
      return new Blob([data], { type: "audio/webm" });
    },
  };
}
