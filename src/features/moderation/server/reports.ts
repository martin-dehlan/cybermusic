import type { Db } from "@/lib/db";
import { NotFound, TooMany } from "@/lib/api-error";
import type { CreateReportInput, ReportTargetType } from "../schemas";

/** New reports per user and hour. Held in the database: on Workers, rateLimit() is approximate and per minute. */
export const REPORTS_PER_HOUR = 10;

/** The visible_* views: what is already taken down cannot be reported. */
const TARGET_SQL: Record<ReportTargetType, string> = {
  song: "SELECT '' AS audio_url FROM visible_songs WHERE id = ?",
  track: "SELECT COALESCE(ipfs_url, '') AS audio_url FROM visible_tracks WHERE id = ?",
  comment: "SELECT '' AS audio_url FROM visible_comments WHERE id = ?",
};

/**
 * Store a report. Reporting the same thing again changes nothing and is not an error; it does
 * not count towards the limit either. A track counts as new once its audio was replaced.
 */
export async function createReport(
  db: Db,
  userId: string,
  { targetType, targetId, reason, details }: CreateReportInput,
  now = Math.floor(Date.now() / 1000)
): Promise<"created" | "already-reported"> {
  const target = await db.first<{ audio_url: string }>(TARGET_SQL[targetType], targetId);
  if (!target) throw NotFound(`This ${targetType} no longer exists`);

  // One statement, so requests at the same time can't all pass the limit.
  const res = await db.run(
    `INSERT INTO reports (target_type, target_id, audio_url, reporter_id, reason, details, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?
     WHERE (SELECT COUNT(*) FROM reports WHERE reporter_id = ? AND created_at > ?) < ?
     ON CONFLICT (reporter_id, target_type, target_id, audio_url) DO NOTHING`,
    targetType,
    targetId,
    target.audio_url,
    userId,
    reason,
    details || null,
    now,
    userId,
    now - 3600,
    REPORTS_PER_HOUR
  );
  if (res.changes > 0) return "created";

  const mine = await db.first(
    "SELECT id FROM reports WHERE reporter_id = ? AND target_type = ? AND target_id = ? AND audio_url = ?",
    userId,
    targetType,
    targetId,
    target.audio_url
  );
  if (mine) return "already-reported";

  const oldest = await db.first<{ at: number | null }>(
    "SELECT MIN(created_at) AS at FROM reports WHERE reporter_id = ? AND created_at > ?",
    userId,
    now - 3600
  );
  throw TooMany("Too many reports", Math.max(1, (oldest?.at ?? now) + 3600 - now));
}
