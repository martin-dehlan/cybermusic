import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireUserId } from "@/lib/api-auth";
import { withErrors, NotFound } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { getDb } from "@/lib/db";
import { rateLimit } from "@/lib/rate-limit";
import { completeUploadSchema } from "@/features/storage/schemas";
import { getPinata } from "@/features/storage/server/pinata";
import { completeUpload } from "@/features/storage/server/uploads";

type Ctx = { params: Promise<{ id: string }> };

/** The browser reports the Pinata file id; the server checks it with Pinata and records it. */
export const POST = withErrors<Ctx>(async (req, { params }) => {
  // Few per minute: every call is a Pinata request, and Pinata Free caps those and the file count.
  await rateLimit(req as NextRequest, { limit: 10, windowMs: 60_000, scope: "uploads:complete" });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) throw NotFound("Upload not found");
  const { fileId } = await parseJson(req, completeUploadSchema);
  const userId = await requireUserId();
  const pinata = getPinata(new URL(req.url).origin);
  const result = await completeUpload(await getDb(), pinata, userId, id, fileId);
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
});
