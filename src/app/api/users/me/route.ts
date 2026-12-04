import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, Unauthorized } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { requireRecentSignIn, requireUserId } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { profileUpdateSchema } from "@/features/profile/schemas";
import { getPublicProfile, updateProfile } from "@/features/profile/server/profile";
import { deleteAccountSchema } from "@/features/account/schemas";
import { deleteAccount } from "@/features/account/server/delete-account";
import { getPinataOrNull } from "@/features/storage/server/pinata";

/** Update the signed-in user's own profile (name, bio, avatar). */
export const PATCH = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 20, windowMs: 60_000, scope: "profile-update" });
  const update = await parseJson(req, profileUpdateSchema);
  const userId = await requireUserId();
  const db = await getDb();
  if (!(await updateProfile(db, userId, update))) throw Unauthorized();
  return NextResponse.json(await getPublicProfile(db, userId));
});

/**
 * Delete the signed-in user's account (#12). Solo songs and unused files go; credits on
 * shared and minted songs move to a placeholder account. The client signs out afterwards
 * (the session rows are already gone, so the cookie stops working on its next check).
 */
export const DELETE = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 10, windowMs: 60_000, scope: "account-delete" });
  await parseJson(req, deleteAccountSchema);
  // Deleting cannot be undone: a stolen or left-open session must not be enough (#105).
  const userId = await requireRecentSignIn();
  const db = await getDb();
  const report = await deleteAccount(db, getPinataOrNull(new URL(req.url).origin), userId);
  if (!report) throw Unauthorized();
  return NextResponse.json({ songsDeleted: report.songsDeleted, songsKept: report.songsKept });
});
