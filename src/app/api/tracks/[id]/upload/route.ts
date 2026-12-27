import { NextRequest, NextResponse } from "next/server";
import { DELETED_USER_ID } from "@/lib/deleted-user";
import { requireUserId } from "@/lib/api-auth";
import { getDb, toCamel } from "@/lib/db";
import { createNotification } from "@/features/social/notifications";
import { withErrors, Conflict, Forbidden, NotFound } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { uploadTrackSchema } from "@/features/songs/schemas";
import { rateLimit } from "@/lib/rate-limit";
import { ownsUpload } from "@/features/storage/server/quota";
import { getPinataOrNull } from "@/features/storage/server/pinata";
import { cidsOf, markAttached, releaseCids } from "@/features/storage/server/unpin";
import { mayBeMinted } from "@/features/songs/minted";
import { LICENCE_VERSION } from "@/lib/licence";

type Ctx = { params: Promise<{ id: string }> };

export const PUT = withErrors<Ctx>(async (req, { params }) => {
  await rateLimit(req as NextRequest, { limit: 30, windowMs: 60_000, scope: "track:upload" });
  const { id } = await params;
  const userId = await requireUserId();
  const { ipfsUrl, rightsVersion } = await parseJson(req, uploadTrackSchema);
  // The stored version must name the wording the user really saw: a tab from before a change asks again.
  if (rightsVersion !== LICENCE_VERSION)
    throw Conflict("The rights confirmation has changed. Reload the page and confirm again.");

  const db = await getDb();
  const track = await db.first<{ creator_id: string; editor_id: string | null; ipfs_url: string | null }>(
    "SELECT * FROM visible_tracks WHERE id = ?",
    id
  );

  if (!track) throw NotFound();

  const isOwner = track.creator_id === userId;
  const isEditor = track.editor_id === userId;
  if (!isOwner && !isEditor) throw Forbidden();
  // A token may list this track's audio once the song's metadata exists (#104).
  const parent = await db.first<{ status: string; meta_url: string | null }>(
    "SELECT status, meta_url FROM visible_songs WHERE id = (SELECT song_id FROM visible_tracks WHERE id = ?)",
    id
  );
  if (parent && mayBeMinted(parent.status, parent.meta_url)) throw Conflict("A song being minted cannot change its tracks");
  // Only audio this user uploaded through /api/uploads (counted in their quota).
  if (!(await ownsUpload(db, userId, ipfsUrl, "audio"))) throw Forbidden("Upload the audio first");

  const now = Math.floor(Date.now() / 1000);
  // Checked again in the write: the track may have been taken down since the read (M6.4).
  const { changes } = await db.run(
    `UPDATE tracks SET ipfs_url = ?, status = 'uploaded', rights_confirmed_at = ?, rights_version = ?
     WHERE id = ? AND EXISTS (SELECT 1 FROM visible_tracks v WHERE v.id = tracks.id)`,
    ipfsUrl,
    now,
    rightsVersion,
    id
  );
  if (changes === 0) throw NotFound();
  await markAttached(db, userId, ipfsUrl, now);
  // A replaced take is unpinned (#26), unless a fork or another track still uses it.
  if (track.ipfs_url && track.ipfs_url !== ipfsUrl)
    await releaseCids(db, getPinataOrNull(new URL(req.url).origin), cidsOf([track.ipfs_url]));

  const trackFull = await db.first<{ song_id: number; instrument: string }>(
    "SELECT song_id, instrument FROM visible_tracks WHERE id = ?",
    id
  );
  const song = trackFull
    ? await db.first<{ creator_id: string; name: string }>(
        "SELECT creator_id, name FROM visible_songs WHERE id = ?",
        trackFull.song_id
      )
    : null;

  if (trackFull && song && song.creator_id !== userId && song.creator_id !== DELETED_USER_ID) {
    await createNotification(
      song.creator_id,
      "track_uploaded",
      `New audio uploaded for ${trackFull.instrument} on "${song.name}"`,
      trackFull.song_id
    );
  }

  const updated = await db.first("SELECT * FROM visible_tracks WHERE id = ?", id);
  return NextResponse.json(updated ? toCamel(updated) : {});
});
