import type { Db } from "@/lib/db";
import type { PinataClient } from "@/features/storage/server/pinata";
import { cidsOf, releaseCids, releaseUserUploads, type UnpinReport } from "@/features/storage/server/unpin";

/**
 * Account deletion (#12, GDPR erasure).
 *
 * - Songs only this user worked on go, with their tracks, comments and files.
 * - Songs someone else contributed to, and minted songs, stay: the user's credit on them
 *   moves to one placeholder account (DELETED_USER_ID) that has no name, no sign-in and no
 *   personal data. Their tracks on other people's songs stay the same way.
 * - Tracks the user claimed but never uploaded to are opened again.
 * - Their comments and notifications go, their sessions end, their sign-in identities go.
 * - Their uploads that nothing uses any more are unpinned. Files still used by a song that
 *   stays keep their `uploads` row, now under the placeholder, so the quota and a later
 *   delete of that song still see them.
 *
 * Each step is safe to run again, so a request that fails halfway can simply be retried.
 */

/** The account that holds the credits of deleted users. Created on first use. */
export const DELETED_USER_ID = "deleted";

export interface DeleteReport {
  songsDeleted: number;
  songsKept: number;
  unpin: UnpinReport;
}

/** Songs of this user that nobody else contributed to and that were never minted. */
const SOLO_SONGS_SQL = `
  SELECT s.id, s.ipfs_url, s.image, s.meta_url FROM songs s
  WHERE s.creator_id = ? AND s.status <> 'minted'
    AND NOT EXISTS (
      SELECT 1 FROM tracks t
      WHERE t.song_id = s.id
        AND (t.creator_id <> ? OR (t.editor_id IS NOT NULL AND t.editor_id <> ?))
    )`;

export async function deleteAccount(
  db: Db,
  pinata: PinataClient | null,
  userId: string,
  now = Math.floor(Date.now() / 1000)
): Promise<DeleteReport | null> {
  if (userId === DELETED_USER_ID) return null;
  const user = await db.first("SELECT id FROM users WHERE id = ?", userId);
  if (!user) return null;

  const solo = await db.all<{ id: number; ipfs_url: string | null; image: string | null; meta_url: string | null }>(
    SOLO_SONGS_SQL,
    userId,
    userId,
    userId
  );
  const soloIds = solo.map((s) => s.id);
  const inList = soloIds.map(() => "?").join(", ");
  const soloTrackUrls = soloIds.length
    ? await db.all<{ ipfs_url: string | null }>(`SELECT ipfs_url FROM tracks WHERE song_id IN (${inList})`, ...soloIds)
    : [];
  const kept = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM songs WHERE creator_id = ?", userId);

  const D = DELETED_USER_ID;
  await db.batch([
    { sql: "INSERT OR IGNORE INTO users (id, auth_provider) VALUES (?, 'deleted')", params: [D] },
    // Solo songs: tracks first (comments and notifications on the song cascade with it).
    ...(soloIds.length
      ? [
          { sql: `DELETE FROM tracks WHERE song_id IN (${inList})`, params: soloIds },
          { sql: `DELETE FROM songs WHERE id IN (${inList})`, params: soloIds },
        ]
      : []),
    // Claimed on someone else's song but never uploaded: open it for the next musician.
    { sql: "UPDATE tracks SET editor_id = NULL, status = 'open' WHERE editor_id = ? AND status = 'editing'", params: [userId] },
    { sql: "UPDATE songs SET creator_id = ? WHERE creator_id = ?", params: [D, userId] },
    { sql: "UPDATE tracks SET creator_id = ? WHERE creator_id = ?", params: [D, userId] },
    { sql: "UPDATE tracks SET editor_id = ? WHERE editor_id = ?", params: [D, userId] },
    { sql: "DELETE FROM comments WHERE user_id = ?", params: [userId] },
    { sql: "DELETE FROM notifications WHERE user_id = ?", params: [userId] },
    { sql: "DELETE FROM auth_sessions WHERE user_id = ?", params: [userId] },
  ]);

  // Files of the deleted songs (any uploader), then everything the user uploaded that
  // nothing uses now. Must run before the user row goes: its cascade drops upload rows.
  const songFiles = await releaseCids(
    db,
    pinata,
    cidsOf(solo.flatMap((s) => [s.ipfs_url, s.image, s.meta_url]).concat(soloTrackUrls.map((t) => t.ipfs_url))),
    now
  );
  const own = await releaseUserUploads(db, pinata, userId, now);

  await db.batch([
    // Still in use by a song that stays, or the unpin failed: keep the row, without the user.
    { sql: "UPDATE uploads SET user_id = ? WHERE user_id = ? AND status = 'complete'", params: [D, userId] },
    // Cascades: identities, sessions, pending uploads.
    { sql: "DELETE FROM users WHERE id = ?", params: [userId] },
  ]);

  const merge = (k: keyof UnpinReport) => [...new Set([...songFiles[k], ...own[k]])];
  return {
    songsDeleted: soloIds.length,
    songsKept: (kept?.n ?? 0) - soloIds.length,
    unpin: { unpinned: merge("unpinned"), kept: merge("kept"), failed: merge("failed") },
  };
}
