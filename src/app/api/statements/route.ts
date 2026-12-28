import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { getDb } from "@/lib/db";
import { withErrors } from "@/lib/api-error";
import { listStatements } from "@/features/moderation/server/statements";

/** Why something of the signed-in user was taken down (M6.5). */
export const GET = withErrors(async () => {
  const userId = await requireUserId();
  return NextResponse.json(await listStatements(await getDb(), userId), { headers: { "Cache-Control": "private, no-store" } });
});
