import { NextRequest, NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { getDb } from "@/lib/db";
import { withErrors, Forbidden, NotFound } from "@/lib/api-error";
import { rateLimit } from "@/lib/rate-limit";
import { getPinataOrNull } from "@/features/storage/server/pinata";
import { cidsOf, releaseCids } from "@/features/storage/server/unpin";

type Ctx = { params: Promise<{ id: string }> };

export const DELETE = withErrors<Ctx>(async (req, { params }) => {
  await rateLimit(req as NextRequest, { limit: 30, windowMs: 60_000, scope: "track:delete" });
  const { id } = await params;
  const userId = await requireUserId();

  const db = await getDb();
  const track = await db.first<{ creator_id: string; ipfs_url: string | null }>(
    "SELECT * FROM tracks WHERE id = ?",
    id
  );

  if (!track) throw NotFound();
  if (track.creator_id !== userId) throw Forbidden();

  await db.run("DELETE FROM tracks WHERE id = ?", id);
  // Delete = unpin (#26): its audio goes from Pinata unless a fork or another track uses it.
  await releaseCids(db, getPinataOrNull(new URL(req.url).origin), cidsOf([track.ipfs_url]));
  return NextResponse.json({ success: true });
});
