import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, Unauthorized } from "@/lib/api-error";
import { requireUserId } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { exportAccount } from "@/features/account/server/export-account";

/** Download everything stored about the signed-in user as JSON (#12). */
export const GET = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 5, windowMs: 60_000, scope: "account-export" });
  const userId = await requireUserId();
  const data = await exportAccount(await getDb(), userId);
  if (!data) throw Unauthorized();
  const day = data.exportedAt.slice(0, 10);
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="cybermusic-data-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
});
