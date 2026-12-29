import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/api-auth";
import { getDb } from "@/lib/db";
import { withErrors } from "@/lib/api-error";
import { parseJson, parseQuery } from "@/lib/api-validate";
import { rateLimit } from "@/lib/rate-limit";
import { moderateSchema, moderationQuerySchema } from "@/features/moderation/schemas";
import { listLog, listQueue, listTakedowns } from "@/features/moderation/server/lists";
import { moderate } from "@/features/moderation/server/moderate";
import { listNotices } from "@/features/moderation/server/notices";
import { getPinataOrNull } from "@/features/storage/server/pinata";

// Admins only (M6.4). The role is checked before anything is parsed: others learn nothing.

/** Open reports, what is down, the action log, or notices (open or closed). */
export const GET = withErrors(async (req) => {
  const adminId = await requireAdmin();
  const { list, before } = parseQuery(req as NextRequest, moderationQuerySchema);
  const db = await getDb();
  const result =
    list === "reports"
      ? await listQueue(db, adminId)
      : list === "takedowns"
        ? await listTakedowns(db, adminId, before)
        : list === "log"
          ? await listLog(db, adminId, before)
          : await listNotices(db, adminId, list === "closed_notices", before);
  return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
});

/** Take down, delete the files, restore, or dismiss the reports. */
export const POST = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 60, windowMs: 60_000, scope: "moderate" });
  const adminId = await requireAdmin();
  const input = await parseJson(req, moderateSchema);
  return NextResponse.json(await moderate(await getDb(), getPinataOrNull(new URL(req.url).origin), adminId, input));
});
