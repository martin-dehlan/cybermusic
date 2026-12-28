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
import { mayBeMinted } from "@/features/songs/minted";

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrors<Ctx>(async (_req, { params }) => {
  const { id } = await params;
  const db = await getDb();

  const song = await db.first("SELECT * FROM visible_songs WHERE id = ?", id);
  if (!song) throw NotFound();

  const tracks = await db.all(
    `SELECT t.*, u.name as editor_name, u.address as editor_address
     FROM visible_tracks t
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
    "SELECT * FROM visible_songs WHERE id = ?",
    id
  );

  if (!song) throw NotFound();
  if (song.creator_id !== userId) throw Forbidden();
  if (mayBeMinted(song.status, song.meta_url)) throw BadRequest("A song that may be minted cannot be deleted");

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
  }>("SELECT * FROM visible_songs WHERE id = ?", id);

  if (!song) throw NotFound();
  if (song.creator_id !== userId) throw Forbidden();

  const body = await parseJson(req, patchSongSchema);
  const changes = (k: "status" | "ipfs_url" | "image" | "meta_url") => body[k] !== undefined && body[k] !== song[k];
  const wasMintable = mayBeMinted(song.status, song.meta_url);
  // A token may point at the song's files once its metadata exists (#104).
  if (song.status === "minted") {
    if ((["status", "ipfs_url", "image", "meta_url"] as const).some(changes))
      throw Conflict("A minted song's files and status cannot change");
  } else if (wasMintable) {
    // Metadata exists, mint not reported: the mix and cover are frozen, the status only moves
    // on to "minted" (or stays), and the metadata may be written again for a retried mint.
    if (changes("ipfs_url") || changes("image")) throw Conflict("A song being minted cannot change its files");
    if (body.status !== undefined && body.status !== "meta" && body.status !== "minted")
      throw Conflict("A song being minted cannot go back");
  }
  // "meta" and "minted" need the metadata file: no mint without it.
  if ((body.status === "meta" || body.status === "minted") && !(body.meta_url ?? song.meta_url))
    throw BadRequest("Upload the NFT metadata first");
  // The song's mix must be audio this user uploaded (counted in their quota), like tracks.
  if (body.ipfs_url && !(await ownsUpload(db, userId, body.ipfs_url, "audio")))
    throw Forbidden("Upload the audio first");
  // Metadata too: a URL naming someone else's file would keep it pinned for good (#104).
  if (body.meta_url && body.meta_url !== song.meta_url && !(await ownsUpload(db, userId, body.meta_url, "metadata")))
    throw Forbidden("Upload the NFT metadata first");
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
  // Checked again in the write: a takedown since the read may have deleted the files (M6.4).
  const { changes: written } = await db.run(
    `UPDATE songs SET ${updates.join(", ")} WHERE id = ? AND EXISTS (SELECT 1 FROM visible_songs v WHERE v.id = songs.id)`,
    ...values
  );
  if (written === 0) throw NotFound();

  const now = Math.floor(Date.now() / 1000);
  for (const k of ["ipfs_url", "image", "meta_url"] as const) await markAttached(db, userId, body[k], now);

  // A replaced mix or cover is unpinned (#26), unless something else uses it. Never once the
  // song may be minted (#104): a token may point at those files, old metadata included.
  if (!wasMintable && !mayBeMinted(body.status ?? song.status, body.meta_url ?? song.meta_url)) {
    const replaced = (["ipfs_url", "image", "meta_url"] as const)
      .filter((k) => body[k] !== undefined && body[k] !== song[k])
      .map((k) => song[k]);
    await releaseCids(db, getPinataOrNull(new URL(req.url).origin), cidsOf(replaced));
  }

  const updated = await db.first("SELECT * FROM visible_songs WHERE id = ?", id);
  return NextResponse.json(updated ? toCamel(updated) : {});
});
