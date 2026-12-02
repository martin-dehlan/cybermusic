import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { withErrors } from "@/lib/api-error";
import { getDb } from "@/lib/db";
import { userUsage } from "@/features/storage/server/quota";

/** The signed-in user's storage: used, reserved by unfinished uploads, and quota. */
export const GET = withErrors(async () => {
  const userId = await requireUserId();
  const usage = await userUsage(await getDb(), userId, Math.floor(Date.now() / 1000));
  return NextResponse.json(usage, { headers: { "Cache-Control": "private, no-store" } });
});
