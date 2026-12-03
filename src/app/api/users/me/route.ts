import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, Unauthorized } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { requireUserId } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { profileUpdateSchema } from "@/features/profile/schemas";
import { getPublicProfile, updateProfile } from "@/features/profile/server/profile";

/** Update the signed-in user's own profile (name, bio, avatar). */
export const PATCH = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 20, windowMs: 60_000, scope: "profile-update" });
  const update = await parseJson(req, profileUpdateSchema);
  const userId = await requireUserId();
  const db = await getDb();
  if (!(await updateProfile(db, userId, update))) throw Unauthorized();
  return NextResponse.json(await getPublicProfile(db, userId));
});
