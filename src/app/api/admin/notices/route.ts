import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-auth";
import { getDb } from "@/lib/db";
import { withErrors } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { rateLimit } from "@/lib/rate-limit";
import { closeNoticeSchema } from "@/features/moderation/schemas";
import { closeNotice } from "@/features/moderation/server/notices";

/** Close a notice (M6.5), admins only. The lists come from /api/admin/moderation. */
export const POST = withErrors(async (req) => {
  await rateLimit(req, { limit: 60, windowMs: 60_000, scope: "moderate" });
  const adminId = await requireAdmin();
  await closeNotice(await getDb(), adminId, await parseJson(req, closeNoticeSchema));
  return NextResponse.json({ closed: true });
});
