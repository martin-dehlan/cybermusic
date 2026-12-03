import { z } from "zod";

/** The word the user types to confirm, so a stray request (or click) can't delete an account. */
export const DELETE_CONFIRM_WORD = "delete";

export const deleteAccountSchema = z.object({ confirm: z.literal(DELETE_CONFIRM_WORD) }).strict();
