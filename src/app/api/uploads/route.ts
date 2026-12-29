import { NextRequest, NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { withErrors } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { getDb } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { createUploadSchema } from "@/features/storage/schemas";
import { getPinata } from "@/features/storage/server/pinata";
import { createUpload } from "@/features/storage/server/uploads";

/** Sign a short-lived upload URL. The browser sends the file straight to Pinata with it. */
export const POST = withErrors(async (req) => {
  // Few per minute: every call is a Pinata request, and Pinata Free caps those and the file count.
  await rateLimit(req as NextRequest, { limit: 10, windowMs: 60_000, scope: "uploads:sign" });
  const input = await parseJson(req, createUploadSchema);
  const userId = await requireUserId();
  const pinata = getPinata(new URL(req.url).origin);
  const ticket = await createUpload(await getDb(), pinata, userId, input);
  return NextResponse.json(ticket, { status: 201, headers: { "Cache-Control": "no-store" } });
});
