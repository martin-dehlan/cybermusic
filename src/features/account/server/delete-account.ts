import type { Db } from "@/lib/db";
import { DELETED_USER_ID } from "@/lib/deleted-user";
import type { PinataClient } from "@/features/storage/server/pinata";
import { cidsOf, releaseCids, releaseUserUploads, type UnpinReport } from "@/features/storage/server/unpin";

/**
 * Account deletion (#12, GDPR erasure).
 *
 * - Songs only this user worked on go, with their tracks, comments and files.
 * - Songs someone else contributed to, and songs that may be minted (a metadata URL), stay:
 *   the user's credit on them moves to one placeholder account (DELETED_USER_ID) that has
 *   no name, no sign-in and no personal data. Their tracks on other people's songs too.
 * - Tracks the user claimed but never uploaded to are opened again.
 * - Reports they sent stay for the moderators, without their id and their own words (M6.3).
 * - What they decided as an admin stays in the log without their id (M6.4, ON DELETE SET NULL).
 * - Statements of reasons they were given go (M6.5, cascade). Notices of illegal content stay: they
 *   are sent without an account and nothing links them to one.
 * - Their comments and notifications go, their sessions end, their sign-in identities go.
 * - Their uploads that nothing uses any more are unpinned. Files still used by a song that
 *   stays keep their `uploads` row, now under the placeholder, so the quota and a later
 *   delete of that song still see them.
 *
 * Each step is safe to run again, and the session ends only in the last one, so a request
 * that fails halfway can be retried by the same user.
 */

export { DELETED_USER_ID };

export interface DeleteReport {
  songsDeleted: number;
  songsKept: number;
  unpin: UnpinReport;
}

/**
 * Songs of this user that nobody else contributed to and that may not have been minted.
 * A metadata URL counts as a possible mint: the mint flow stops at status 'meta' (#104),
 * and once a token points at the files they must stay pinned.
 */
const SOLO_SONGS_SQL = `
  SELECT s.id, s.ipfs_url, s.image FROM songs s
  WHERE s.creator_id = ? AND s.meta_url IS NULL AND s.status NOT IN ('meta', 'minted')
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

  // 1. Solo songs go. Safe to repeat: a retry finds the ones that are left.
  const solo = await db.all<{ id: number; ipfs_url: string | null; image: string | null }>(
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
  if (soloIds.length) {
    // Tracks first; comments and notifications on the song cascade with it.
    await db.batch([
      { sql: `DELETE FROM tracks WHERE song_id IN (${inList})`, params: soloIds },
      { sql: `DELETE FROM songs WHERE id IN (${inList})`, params: soloIds },
    ]);
  }

  // 2. Unpin: files of the deleted songs (any uploader), then everything the user uploaded
  // that nothing uses now. Before the user row goes: its cascade drops upload rows.
  const songFiles = await releaseCids(
    db,
    pinata,
    cidsOf(solo.flatMap((s) => [s.ipfs_url, s.image]).concat(soloTrackUrls.map((t) => t.ipfs_url))),
    now
  );
  const own = await releaseUserUploads(db, pinata, userId, now);

  // 3. Everything else in one batch, all or nothing: the sessions only end here, so a
  // request that failed before this point can be retried by the same signed-in user.
  const kept = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM songs WHERE creator_id = ?", userId);
  const D = DELETED_USER_ID;
  await db.batch([
    { sql: "INSERT OR IGNORE INTO users (id, auth_provider) VALUES (?, 'deleted')", params: [D] },
    // Claimed on someone else's song but never uploaded: open it for the next musician.
    { sql: "UPDATE tracks SET editor_id = NULL, status = 'open' WHERE editor_id = ? AND status = 'editing'", params: [userId] },
    { sql: "UPDATE songs SET creator_id = ? WHERE creator_id = ?", params: [D, userId] },
    { sql: "UPDATE tracks SET creator_id = ? WHERE creator_id = ?", params: [D, userId] },
    { sql: "UPDATE tracks SET editor_id = ? WHERE editor_id = ?", params: [D, userId] },
    { sql: "DELETE FROM comments WHERE user_id = ?", params: [userId] },
    { sql: "DELETE FROM notifications WHERE user_id = ?", params: [userId] },
    { sql: "UPDATE reports SET reporter_id = NULL, details = NULL WHERE reporter_id = ?", params: [userId] },
    // Still used by a song that stays, NFT metadata, or the unpin failed: keep the row
    // without the user. Failed unpins are retried by the placeholder's sweep (uploads.ts).
    { sql: "UPDATE uploads SET user_id = ? WHERE user_id = ? AND status = 'complete'", params: [D, userId] },
    // A pending sign-in code for their email login holds the address: it goes too.
    {
      sql: "DELETE FROM email_login_codes WHERE email IN (SELECT provider_account_id FROM user_identities WHERE user_id = ? AND provider = 'email')",
      params: [userId],
    },
    // Cascades: identities, sessions, pending uploads, statements of reasons.
    { sql: "DELETE FROM users WHERE id = ?", params: [userId] },
  ]);

  const merge = (k: keyof UnpinReport) => [...new Set([...songFiles[k], ...own[k]])];
  return {
    songsDeleted: soloIds.length,
    songsKept: kept?.n ?? 0,
    unpin: { unpinned: merge("unpinned"), kept: merge("kept"), failed: merge("failed") },
  };
}
