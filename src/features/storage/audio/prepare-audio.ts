import { AUDIO_RULES, UPLOAD_KINDS, baseMime, uploadProblem } from "../schemas";

/** What the browser needs to check and compress audio. Injected so tests can fake it. */
export interface AudioDeps {
  /** Duration from the container headers without decoding; null when it cannot tell. */
  probeDuration(file: Blob): Promise<number | null>;
  /** Decode to PCM; throws when the bytes are not audio the browser can read. */
  decode(bytes: ArrayBuffer): Promise<AudioBuffer>;
  /** Whether this browser can encode Opus (WebCodecs) for this buffer. */
  canEncodeOpus(buffer: AudioBuffer): Promise<boolean>;
  /** Encode to Opus in a WebM container (more than two channels are mixed down to stereo). */
  encodeOpusWebm(buffer: AudioBuffer, bitrate: number): Promise<Blob>;
}

export interface PreparedAudio {
  blob: Blob;
  durationSeconds: number;
  /** True when the returned blob is our Opus/WebM encode, false when it is the original. */
  compressed: boolean;
}

/** A file the user has to change; the message is meant for them. */
export class AudioRejected extends Error {}

const OPUS_CONTAINERS = ["audio/webm", "audio/ogg"];
// Containers that may hold lossless audio (MP4/M4A can carry ALAC). The header probe
// below protects memory from long files either way.
const LOSSLESS = ["audio/wav", "audio/x-wav", "audio/flac", "audio/mp4", "audio/x-m4a"];
const fmtMin = (s: number) => `${Math.round(s / 60)} min`;
const tooLong = () => new AudioRejected(`Audio too long (max ${fmtMin(AUDIO_RULES.maxDurationSeconds)})`);

/**
 * Validate an audio file and compress it to Opus/WebM before upload (#24):
 * type, size, duration and decodability are checked here; the signed upload URL
 * enforces type and size again on Pinata's side.
 */
export async function prepareAudio(file: Blob, deps: AudioDeps = browserAudioDeps()): Promise<PreparedAudio> {
  const mime = baseMime(file.type);
  if (!(UPLOAD_KINDS.audio.mimeTypes as readonly string[]).includes(mime))
    throw new AudioRejected(`Unsupported audio type: ${file.type || "unknown"}`);
  if (file.size === 0) throw new AudioRejected("File is empty");
  const maxInput = LOSSLESS.includes(mime) ? AUDIO_RULES.maxInputBytesLossless : AUDIO_RULES.maxInputBytesLossy;
  if (file.size > maxInput) throw new AudioRejected(`File too large (max ${Math.floor(maxInput / 1024 / 1024)} MB)`);

  // Cheap duration check first, so a 3-hour file is refused before it is decoded into memory.
  const probed = await deps.probeDuration(file).catch(() => null);
  if (probed != null && probed > AUDIO_RULES.maxDurationSeconds) throw tooLong();

  let buffer: AudioBuffer;
  try {
    buffer = await deps.decode(await file.arrayBuffer());
  } catch {
    throw new AudioRejected("Could not read this audio file");
  }
  const durationSeconds = buffer.duration;
  if (!(durationSeconds > 0)) throw new AudioRejected("Audio is empty");
  if (durationSeconds > AUDIO_RULES.maxDurationSeconds) throw tooLong();

  const bitrate = (file.size * 8) / durationSeconds;
  const alreadySmall = OPUS_CONTAINERS.includes(mime) && bitrate <= AUDIO_RULES.keepBitrate;

  let out: PreparedAudio = { blob: file, durationSeconds, compressed: false };
  let encoderMissing = false;
  if (!alreadySmall) {
    if (await deps.canEncodeOpus(buffer).catch(() => false)) {
      try {
        const encoded = await deps.encodeOpusWebm(buffer, AUDIO_RULES.targetBitrate);
        if (encoded.size > 0 && encoded.size < file.size) out = { blob: encoded, durationSeconds, compressed: true };
      } catch (err) {
        // Codec glitch: fall back to the original if it fits.
        console.warn("[storage] Opus encode failed, uploading the original", err);
      }
    } else {
      encoderMissing = true;
    }
  }

  const problem = uploadProblem("audio", out.blob.type, out.blob.size);
  if (problem) {
    if (out.compressed || alreadySmall) throw new AudioRejected(problem);
    throw new AudioRejected(
      encoderMissing
        ? `${problem}. This browser cannot compress audio; try a shorter file or another browser.`
        : `${problem}. Compressing this file failed; try a shorter file or another format.`
    );
  }
  return out;
}

/** Real browser implementation: Web Audio decode, WebCodecs + Mediabunny encode (loaded on demand). */
export function browserAudioDeps(): AudioDeps {
  const OPUS_RATE = 48_000; // Opus runs at 48 kHz; decoding at that rate resamples for free.
  return {
    async probeDuration(file) {
      const { Input, BlobSource, ALL_FORMATS } = await import("mediabunny");
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      try {
        return await input.computeDuration();
      } catch {
        return null; // unknown container: the decode below still checks duration
      } finally {
        input.dispose();
      }
    },
    async decode(bytes) {
      const ctx = new OfflineAudioContext(1, 1, OPUS_RATE);
      return ctx.decodeAudioData(bytes);
    },
    async canEncodeOpus(buffer) {
      if (typeof AudioEncoder === "undefined") return false;
      const { canEncodeAudio } = await import("mediabunny");
      return canEncodeAudio("opus", {
        numberOfChannels: Math.min(buffer.numberOfChannels, 2), // encodeOpusWebm mixes down
        sampleRate: buffer.sampleRate,
      });
    },
    async encodeOpusWebm(buffer, bitrate) {
      const { Output, WebMOutputFormat, BufferTarget, AudioBufferSource, Quality } = await import("mediabunny");
      const output = new Output({ format: new WebMOutputFormat(), target: new BufferTarget() });
      const source = new AudioBufferSource({ codec: "opus", quality: new Quality({ bitrate }) });
      output.addAudioTrack(source);
      await output.start();
      await source.add(await toStereo(buffer));
      await output.finalize();
      const data = output.target.buffer;
      if (!data) throw new Error("Encoder produced no data");
      return new Blob([data], { type: "audio/webm" });
    },
  };
}

/** Mix more than two channels down to stereo (Opus in WebCodecs is mono/stereo). */
async function toStereo(buffer: AudioBuffer): Promise<AudioBuffer> {
  if (buffer.numberOfChannels <= 2) return buffer;
  const ctx = new OfflineAudioContext(2, buffer.length, buffer.sampleRate);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination); // Web Audio's speaker down-mix rules
  src.start();
  return ctx.startRendering();
}
