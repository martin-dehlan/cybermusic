import type { Db } from "@/lib/db";
import { toCamel, toCamelAll } from "@/lib/db";

/**
 * Data export (#12, GDPR access and portability): everything stored about the user, as
 * JSON. Session ids are left out (they are credentials); the rest is the user's own rows.
 * Songs list the ones they created; tracks the ones they created or recorded.
 */
export async function exportAccount(db: Db, userId: string) {
  const user = await db.first(
    "SELECT id, name, email, address, bio, avatar, auth_provider, is_admin, created_at FROM users WHERE id = ?",
    userId
  );
  if (!user) return null;
  const [identities, sessions, songs, tracks, comments, notifications, uploads, reports, moderationActions, closedNotices, statements] = await Promise.all([
    db.all("SELECT provider, provider_account_id, created_at FROM user_identities WHERE user_id = ? ORDER BY created_at", userId),
    db.all("SELECT method, created_at, expires_at FROM auth_sessions WHERE user_id = ? ORDER BY created_at", userId),
    db.all(
      "SELECT id, name, genre, bpm, duration, status, image, ipfs_url, meta_url, plays, created_at FROM songs WHERE creator_id = ? ORDER BY created_at",
      userId
    ),
    db.all(
      `SELECT id, song_id, instrument, status, ipfs_url, rights_confirmed_at, rights_version, created_at,
              (creator_id = ?) AS created_by_you, (editor_id = ?) AS recorded_by_you
       FROM tracks WHERE creator_id = ? OR editor_id = ? ORDER BY created_at`,
      userId,
      userId,
      userId,
      userId
    ),
    db.all("SELECT id, song_id, body, created_at FROM comments WHERE user_id = ? ORDER BY created_at", userId),
    db.all("SELECT type, message, song_id, read, created_at FROM notifications WHERE user_id = ? ORDER BY created_at", userId),
    db.all(
      "SELECT kind, mime_type, status, cid, size, created_at, completed_at FROM uploads WHERE user_id = ? ORDER BY created_at",
      userId
    ),
    db.all(
      "SELECT target_type, target_id, audio_url, reason, details, created_at FROM reports WHERE reporter_id = ? ORDER BY created_at",
      userId
    ),
    // Admins only: what they decided. Empty for everyone else.
    db.all(
      "SELECT action, target_type, target_id, reason, note, created_at FROM moderation_actions WHERE admin_id = ? ORDER BY id",
      userId
    ),
    // Admins only: legal notices they answered, without what the sender wrote.
    db.all("SELECT reference, outcome, answer, closed_at FROM notices WHERE closed_by = ? ORDER BY closed_at", userId),
    // Why something of theirs was taken down (M6.5).
    db.all(
      "SELECT action_id AS decision, what, quote, reason, ground, basis, facts, source, created_at FROM statements WHERE user_id = ? ORDER BY action_id",
      userId
    ),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    user: toCamel(user),
    identities: toCamelAll(identities),
    sessions: toCamelAll(sessions),
    songs: toCamelAll(songs),
    tracks: toCamelAll(tracks).map((t) => ({
      ...t,
      createdByYou: Boolean(t.createdByYou),
      recordedByYou: Boolean(t.recordedByYou),
    })),
    comments: toCamelAll(comments),
    notifications: toCamelAll(notifications),
    uploads: toCamelAll(uploads),
    reports: toCamelAll(reports),
    moderationActions: toCamelAll(moderationActions),
    closedNotices: toCamelAll(closedNotices),
    statements: toCamelAll(statements),
  };
}
