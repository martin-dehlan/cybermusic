import { z } from "zod";
import { instrumentSchema } from "@/lib/schemas";

// No control, direction or zero-width characters in a name shown across the app (a name of only
// U+200B would look empty; bidi overrides can reorder what readers see). Escapes only, so the
// source holds no invisible characters.
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f؜​-‏‪-‮⁠-⁩﻿]/;
const noControlChars = (s: string) => !FORBIDDEN.test(s);

export const NAME_MAX = 40;
export const BIO_MAX = 280;

/** PATCH /api/users/me: every field optional; "" clears name or bio, null clears the avatar. */
export const profileUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .max(NAME_MAX)
      .refine(noControlChars, "Name contains characters that aren't allowed")
      .transform((s) => s || null)
      .optional(),
    bio: z
      .string()
      .trim()
      .max(BIO_MAX)
      // Line breaks are fine in a bio; other control characters are not.
      .refine((s) => noControlChars(s.replace(/\n/g, "")), "Bio contains characters that aren't allowed")
      .transform((s) => s || null)
      .optional(),
    avatar: instrumentSchema.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export type ProfileUpdate = z.infer<typeof profileUpdateSchema>;

/** What GET /api/users/[id] returns. */
export interface PublicProfile {
  id: string;
  name: string | null;
  address: string | null;
  bio: string | null;
  avatar: string | null;
  createdAt: number;
}
