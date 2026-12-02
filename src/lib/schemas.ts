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
