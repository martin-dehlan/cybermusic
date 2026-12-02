import { NextRequest, NextResponse } from "next/server";
import { requireUserId } from "@/lib/api-auth";
import { getDb, toCamel, toCamelAll } from "@/lib/db";
import { withErrors, BadRequest, Conflict, Forbidden, NotFound } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { patchSongSchema } from "@/features/songs/schemas";
import { rateLimit } from "@/lib/rate-limit";
import { ownsUpload } from "@/features/storage/server/quota";
import { getPinataOrNull } from "@/features/storage/server/pinata";
import { cidsOf, markAttached, releaseCids } from "@/features/storage/server/unpin";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrors<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const db = await getDb();

  const song = await db.first("SELECT * FROM songs WHERE id = ?", id);
  if (!song) throw NotFound();

  const tracks = await db.all(
    `SELECT t.*, u.name as editor_name, u.address as editor_address
     FROM tracks t
     LEFT JOIN users u ON t.editor_id = u.id
     WHERE t.song_id = ?
     ORDER BY t.created_at ASC`,
    id
  );

  return NextResponse.json({ ...toCamel(song), tracks: toCamelAll(tracks) });
});

export const DELETE = withErrors<Ctx>(async (req, { params }) => {
  await rateLimit(req as NextRequest, { limit: 30, windowMs: 60_000, scope: "song:delete" });
  const { id } = await params;
  const userId = await requireUserId();

  const db = await getDb();
  const song = await db.first<{
    creator_id: string;
    status: string;
    ipfs_url: string | null;
    image: string | null;
    meta_url: string | null;
  }>(
    "SELECT * FROM songs WHERE id = ?",
    id
  );

  if (!song) throw NotFound();
  if (song.creator_id !== userId) throw Forbidden();
  if (song.status === "minted") throw BadRequest("Cannot delete minted song");

  const trackUrls = await db.all<{ ipfs_url: string | null }>("SELECT ipfs_url FROM tracks WHERE song_id = ?", id);
  await db.batch([
    { sql: "DELETE FROM tracks WHERE song_id = ?", params: [id] },
    { sql: "DELETE FROM songs WHERE id = ?", params: [id] },
  ]);
  // Delete = unpin (#26): files only this song used go from Pinata.
  await releaseCids(
    db,
    getPinataOrNull(new URL(req.url).origin),
    cidsOf([song.ipfs_url, song.image, song.meta_url, ...trackUrls.map((t) => t.ipfs_url)])
  );

  return NextResponse.json({ success: true });
});

export const PATCH = withErrors<Ctx>(async (req, { params }) => {
  await rateLimit(req as NextRequest, { limit: 30, windowMs: 60_000, scope: "song:patch" });
  const { id } = await params;
  const userId = await requireUserId();

  const db = await getDb();
  const song = await db.first<{
    creator_id: string;
    status: string;
    ipfs_url: string | null;
    image: string | null;
    meta_url: string | null;
  }>("SELECT * FROM songs WHERE id = ?", id);

  if (!song) throw NotFound();
  if (song.creator_id !== userId) throw Forbidden();

  const body = await parseJson(req, patchSongSchema);
  // A minted token points at the song's files: they and the status are frozen.
  if (song.status === "minted") {
    const frozen = (["status", "ipfs_url", "image", "meta_url"] as const).some(
      (k) => body[k] !== undefined && body[k] !== song[k]
    );
    if (frozen) throw Conflict("A minted song's files and status cannot change");
  }
  // The song's mix must be audio this user uploaded (counted in their quota), like tracks.
  if (body.ipfs_url && !(await ownsUpload(db, userId, body.ipfs_url, "audio")))
    throw Forbidden("Upload the audio first");
  const updates: string[] = [];
  const values: unknown[] = [];
  for (const [key, value] of Object.entries(body)) {
    if (value !== undefined) {
      updates.push(`${key} = ?`);
      values.push(value);
    }
  }
  if (updates.length === 0) throw BadRequest("No fields to update");

  values.push(id);
  await db.run(`UPDATE songs SET ${updates.join(", ")} WHERE id = ?`, ...values);

  const now = Math.floor(Date.now() / 1000);
  for (const k of ["ipfs_url", "image", "meta_url"] as const) await markAttached(db, userId, body[k], now);

  // A replaced mix, cover or metadata file is unpinned (#26), unless something else uses it.
  // Never for minted songs: the token points at those files.
  if (song.status !== "minted") {
    const replaced = (["ipfs_url", "image", "meta_url"] as const)
      .filter((k) => body[k] !== undefined && body[k] !== song[k])
      .map((k) => song[k]);
    await releaseCids(db, getPinataOrNull(new URL(req.url).origin), cidsOf(replaced));
  }

  const updated = await db.first("SELECT * FROM songs WHERE id = ?", id);
  return NextResponse.json(updated ? toCamel(updated) : {});
});
