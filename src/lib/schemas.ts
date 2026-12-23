import { z } from "zod";
import { INSTRUMENTS } from "@/types";

/**
 * Shared validation primitives. Feature schemas live with their feature
 * (src/features/<feature>/schemas.ts, src/lib/auth/schemas.ts) and build on these.
 */

export const instrumentSchema = z.enum(INSTRUMENTS);

export const ipfsUrl = z
  .string()
  .url()
  .max(500)
  .refine((s) => /^https?:\/\/.+\/ipfs\/.+/.test(s) || s.startsWith("ipfs://"), "Must be an IPFS URL");

// No control, direction or zero-width characters in a name shown across the app (a name of only
// U+200B would look empty; bidi overrides can reorder what readers see). Escapes only, so the
// source holds no invisible characters.
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/;
export const noControlChars = (s: string) => !FORBIDDEN.test(s);

export const NAME_MAX = 40;

/**
 * A name from outside (an OAuth provider) made to fit the rules the profile form enforces:
 * forbidden characters dropped, trimmed, cut to NAME_MAX. Nothing left = null, no display name.
 */
export function cleanName(raw: string | null | undefined): string | null {
  const allowed = (raw ?? "").replace(new RegExp(FORBIDDEN.source, "g"), "").trim();
  // The cut can split a surrogate pair (an emoji): drop the half that is left.
  return allowed.slice(0, NAME_MAX).replace(/[\ud800-\udbff]$/, "").trim() || null;
}
