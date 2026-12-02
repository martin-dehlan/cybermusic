import { describe, it, expect, vi } from "vitest";
import { AUDIO_RULES, UPLOAD_KINDS } from "../schemas";
import { AudioRejected, prepareAudio, type AudioDeps } from "./prepare-audio";

const MB = 1024 * 1024;

/** A Blob that reports a size without allocating it. */
function fakeFile(type: string, size: number): Blob {
  const b = new Blob([new Uint8Array(8)], { type });
  Object.defineProperty(b, "size", { value: size });
  return b;
}

function deps(
  opts: {
    duration?: number;
    probed?: number | null;
    canEncode?: boolean;
    encodedSize?: number;
    decodeFails?: boolean;
    encodeFails?: boolean;
  } = {}
) {
  const d = {
    probeDuration: vi.fn(async () => (opts.probed === undefined ? (opts.duration ?? 60) : opts.probed)),
    decode: vi.fn(async () => {
      if (opts.decodeFails) throw new Error("EncodingError");
      return { duration: opts.duration ?? 60, numberOfChannels: 2, sampleRate: 48_000 } as AudioBuffer;
    }),
    canEncodeOpus: vi.fn(async () => opts.canEncode ?? true),
    encodeOpusWebm: vi.fn(async () => {
      if (opts.encodeFails) throw new Error("codec");
      return fakeFile("audio/webm", opts.encodedSize ?? 700 * 1024);
    }),
  } satisfies AudioDeps;
  return d;
}

describe("prepareAudio", () => {
  it("compresses a WAV to Opus/WebM", async () => {
    const d = deps();
    const out = await prepareAudio(fakeFile("audio/wav", 10 * MB), d);
    expect(out.compressed).toBe(true);
    expect(out.blob.type).toBe("audio/webm");
    expect(out.durationSeconds).toBe(60);
    expect(d.encodeOpusWebm).toHaveBeenCalledWith(expect.anything(), AUDIO_RULES.targetBitrate);
  });

  it("keeps a fresh Opus recording as is (no second encode)", async () => {
    const d = deps();
    // 60 s at ~128 kbps
    const rec = fakeFile("audio/webm;codecs=opus", 960 * 1024);
    const out = await prepareAudio(rec, d);
    expect(out).toMatchObject({ blob: rec, compressed: false });
    expect(d.encodeOpusWebm).not.toHaveBeenCalled();
  });

  it("re-encodes a high-bitrate WebM", async () => {
    const d = deps({ duration: 60 });
    const out = await prepareAudio(fakeFile("audio/webm", 5 * MB), d); // ~700 kbps
    expect(out.compressed).toBe(true);
  });

  it("keeps the original when the encode would be bigger", async () => {
    const original = fakeFile("audio/mpeg", 500 * 1024);
    const out = await prepareAudio(original, deps({ encodedSize: 800 * 1024 }));
    expect(out).toMatchObject({ blob: original, compressed: false });
  });

  it("falls back to the original when the browser cannot encode, if it fits", async () => {
    const original = fakeFile("audio/mpeg", 4 * MB);
    const out = await prepareAudio(original, deps({ canEncode: false }));
    expect(out).toMatchObject({ blob: original, compressed: false });
  });

  it("falls back to the original when the encoder fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const original = fakeFile("audio/flac", 8 * MB);
    const out = await prepareAudio(original, deps({ encodeFails: true }));
    expect(out.blob).toBe(original);
  });

  it("explains when a big file cannot be compressed here", async () => {
    const big = fakeFile("audio/wav", UPLOAD_KINDS.audio.maxBytes + 1);
    await expect(prepareAudio(big, deps({ canEncode: false }))).rejects.toThrow(/cannot compress/);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(prepareAudio(big, deps({ encodeFails: true }))).rejects.toThrow(/Compressing this file failed/);
  });

  it("refuses a too-long file from its headers, before decoding it", async () => {
    const d = deps({ probed: 3 * 3600 });
    await expect(prepareAudio(fakeFile("audio/mpeg", 30 * MB), d)).rejects.toThrow(/too long/);
    expect(d.decode).not.toHaveBeenCalled();
  });

  it("still checks the decoded duration when the headers say nothing", async () => {
    const d = deps({ probed: null, duration: AUDIO_RULES.maxDurationSeconds + 5 });
    await expect(prepareAudio(fakeFile("audio/wav", MB), d)).rejects.toThrow(/too long/);
    expect(d.decode).toHaveBeenCalled();
  });

  it("caps lossy inputs lower than lossless ones", async () => {
    const mp3 = fakeFile("audio/mpeg", AUDIO_RULES.maxInputBytesLossy + 1);
    await expect(prepareAudio(mp3, deps())).rejects.toThrow(/too large/);
    const wav = fakeFile("audio/wav", AUDIO_RULES.maxInputBytesLossy + 1);
    await expect(prepareAudio(wav, deps())).resolves.toMatchObject({ compressed: true });
    const alac = fakeFile("audio/x-m4a", 60 * MB);
    await expect(prepareAudio(alac, deps())).resolves.toMatchObject({ compressed: true });
  });

  it("rejects wrong types, empty, unreadable, too long and huge inputs", async () => {
    await expect(prepareAudio(fakeFile("video/mp4", MB), deps())).rejects.toBeInstanceOf(AudioRejected);
    await expect(prepareAudio(fakeFile("audio/wav", 0), deps())).rejects.toThrow(/empty/);
    await expect(prepareAudio(fakeFile("audio/wav", MB), deps({ decodeFails: true }))).rejects.toThrow(/read/);
    await expect(prepareAudio(fakeFile("audio/wav", MB), deps({ duration: 0 }))).rejects.toThrow(/empty/);
    await expect(
      prepareAudio(fakeFile("audio/wav", MB), deps({ duration: AUDIO_RULES.maxDurationSeconds + 1 }))
    ).rejects.toThrow(/too long/);
    const d = deps();
    await expect(prepareAudio(fakeFile("audio/wav", AUDIO_RULES.maxInputBytesLossless + 1), d)).rejects.toThrow(
      /too large/
    );
    expect(d.decode).not.toHaveBeenCalled();
  });
});
