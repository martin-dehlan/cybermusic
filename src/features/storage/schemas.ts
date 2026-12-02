import { z } from "zod";

/**
 * What a user may upload, per kind. Shared by the browser (early, friendly errors) and the
 * API (the real gate: the signed URL only accepts this type and size).
 */
export const UPLOAD_KINDS = {
  audio: {
    maxBytes: 25 * 1024 * 1024,
    mimeTypes: [
      "audio/webm",
      "audio/ogg",
      "audio/mpeg",
      "audio/mp4",
      "audio/aac",
      "audio/x-m4a",
      "audio/wav",
      "audio/x-wav",
      "audio/flac",
    ],
  },
  image: {
    maxBytes: 5 * 1024 * 1024,
    mimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  },
  metadata: {
    maxBytes: 256 * 1024,
    mimeTypes: ["application/json"],
  },
} as const;

export type UploadKind = keyof typeof UPLOAD_KINDS;

/** Audio rules the browser applies before upload (the server cannot see the bytes). */
export const AUDIO_RULES = {
  /** Longest track or mix we accept. */
  maxDurationSeconds: 10 * 60,
  /**
   * Inputs bigger than this are refused before decoding, which would hold the whole song as
   * float PCM in memory. 10 min of 48 kHz/24-bit stereo WAV is ~170 MB; 10 min of 320 kbps
   * MP3 is ~24 MB.
   */
  maxInputBytesLossless: 180 * 1024 * 1024,
  maxInputBytesLossy: 40 * 1024 * 1024,
  /** Opus target. Transparent enough for a demo mix, ~7 MB for 10 min. */
  targetBitrate: 96_000,
  /** Already Opus/WebM or Ogg at or below this is kept as is (fresh recordings). */
  keepBitrate: 160_000,
} as const;

export const uploadKindSchema = z.enum(Object.keys(UPLOAD_KINDS) as [UploadKind, ...UploadKind[]]);

/** Strip parameters (`audio/webm;codecs=opus` -> `audio/webm`) and lower-case. */
export function baseMime(mime: string): string {
  return mime.split(";")[0].trim().toLowerCase();
}

/** The kind's error for this file, or null when it may be uploaded. */
export function uploadProblem(kind: UploadKind, mimeType: string, size: number): string | null {
  const rule = UPLOAD_KINDS[kind];
  if (!(rule.mimeTypes as readonly string[]).includes(baseMime(mimeType)))
    return `Unsupported file type for ${kind}: ${mimeType || "unknown"}`;
  if (size <= 0) return "File is empty";
  if (size > rule.maxBytes) return `File too large (max ${Math.floor(rule.maxBytes / 1024 / 1024) || "<1"} MB)`;
  return null;
}

export const createUploadSchema = z
  .object({
    kind: uploadKindSchema,
    mimeType: z.string().trim().min(1).max(100),
    size: z.number().int().positive(),
  })
  .superRefine((v, ctx) => {
    const problem = uploadProblem(v.kind, v.mimeType, v.size);
    if (problem) ctx.addIssue({ code: "custom", message: problem });
  });
export type CreateUploadInput = z.infer<typeof createUploadSchema>;

export const completeUploadSchema = z.object({
  fileId: z.string().trim().min(1).max(200),
});

/** What the API returns when it signs an upload. */
export interface UploadTicket {
  uploadId: string;
  url: string;
  /** Multipart fields to send with `file` (Pinata wants `network`). */
  fields: Record<string, string>;
  expiresAt: number;
}

/** What the API returns once the upload is checked and recorded. */
export interface UploadResult {
  cid: string;
  url: string;
  size: number;
}

/** A user's storage, as GET /api/uploads/usage returns it. */
export interface StorageUsage {
  /** Bytes in completed uploads. */
  usedBytes: number;
  /** Bytes held by uploads that were signed but not finished yet. */
  reservedBytes: number;
  quotaBytes: number;
}

/** Shown before deleting anything with uploads (#26): unpinning removes our copy only. */
export const IPFS_DELETE_NOTE =
  "We stop hosting its files, but content on IPFS can stay available from other copies.";
