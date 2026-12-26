import { z } from "zod";
import { INSTRUMENTS, SONG_STATUSES } from "@/types";
import { instrumentSchema, ipfsUrl } from "@/lib/schemas";

const TRACK_STATUS = ["open", "editing", "uploaded"] as const;

export const createSongSchema = z.object({
  name: z.string().trim().min(1).max(200),
  duration: z.number().int().min(1).max(3600),
  bpm: z.number().int().min(20).max(300),
  genre: z.string().trim().max(50).optional().nullable(),
});

export const patchSongSchema = z
  .object({
    status: z.enum(SONG_STATUSES).optional(),
    ipfs_url: ipfsUrl.optional(),
    meta_url: ipfsUrl.optional(),
    name: z.string().trim().min(1).max(200).optional(),
    image: z.string().url().max(500).optional(),
    bpm: z.number().int().min(20).max(300).optional(),
    genre: z.string().trim().max(50).optional().nullable(),
  })
  .refine((o) => Object.keys(o).length > 0, "No fields to update");

export const createTrackSchema = z.object({
  songId: z.number().int().positive(),
  instrument: instrumentSchema,
});

export const uploadTrackSchema = z.object({
  ipfsUrl: ipfsUrl,
  /** The LICENCE_VERSION of the rights confirmation the user ticked (M6.2). No upload without it. */
  rightsVersion: z.string().min(1).max(50),
});

export const tracksQuerySchema = z.object({
  status: z.enum(TRACK_STATUS).optional(),
  instrument: z
    .string()
    .max(200)
    .optional()
    .transform((s) => (s ? s.split(",").filter(Boolean) : undefined))
    .refine(
      (arr) => !arr || arr.every((i) => (INSTRUMENTS as readonly string[]).includes(i)),
      "Invalid instrument"
    ),
});

export const songsQuerySchema = z.object({
  creator: z.string().uuid().optional(),
});

export type CreateSongInput = z.infer<typeof createSongSchema>;
export type PatchSongInput = z.infer<typeof patchSongSchema>;
export type CreateTrackInput = z.infer<typeof createTrackSchema>;
export type UploadTrackInput = z.infer<typeof uploadTrackSchema>;
