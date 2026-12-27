import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { getDb } from "@/lib/db";
import { withErrors } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { rateLimit } from "@/lib/rate-limit";
import { createReportSchema } from "@/features/moderation/schemas";
import { createReport } from "@/features/moderation/server/reports";

/** Report a song, track or comment (M6.3). 201 = stored, 200 = this user reported it before. */
export const POST = withErrors(async (req) => {
  await rateLimit(req, { limit: 20, windowMs: 60_000, scope: "report" });
  const report = await parseJson(req, createReportSchema);
  const userId = await requireUserId();
  const result = await createReport(await getDb(), userId, report);
  return NextResponse.json({ alreadyReported: result === "already-reported" }, { status: result === "created" ? 201 : 200 });
});
