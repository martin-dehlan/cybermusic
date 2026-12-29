import type { Db } from "@/lib/db";
import { hmacHex } from "@/lib/auth/email-code";
import { Conflict, Forbidden, HttpError, TooMany } from "@/lib/api-error";
import type { CloseNoticeInput, CreateNoticeInput, ModerationList, NoticeItem, ReportTargetType } from "../schemas";
import { LOG_PAGE, NEWEST, page, QUEUE_PAGE, READER_IS_ADMIN } from "./lists";
import { loadTargets, publicTarget, type TargetRef } from "./targets";

/**
 * Notices of illegal content (M6.5). Anyone may send one, so the limits are in the database (on
 * Workers, rateLimit() is approximate, per location and per minute). A notice changes nothing by itself: it waits
 * for an admin, and nothing in it is shown to anyone else.
 */

/** Per client IP (IPv6: its /64), counted before anything is stored. */
export const NOTICES_PER_HOUR = 5;
/** From everyone together, so a flood from many addresses stops too. The page then names the mail address. */
export const NOTICES_PER_DAY = 200;

export async function createNotice(
  db: Db,
  sender: { ip: string; secret: string },
  siteHost: string,
  notice: CreateNoticeInput,
  now = Math.floor(Date.now() / 1000)
): Promise<{ reference: string }> {
  await db.run("DELETE FROM notice_ip_sends WHERE window_start < ?", now - 86_400);
  const ipHash = await hmacHex(sender.secret, `notice-ip:${sender.ip}`);
  // One statement each for count and insert, so requests at the same time can't all pass.
  const counted = await db.run(
    `INSERT INTO notice_ip_sends (ip_hash, window_start, sends) VALUES (?, ?, 1)
     ON CONFLICT(ip_hash) DO UPDATE SET
       sends = CASE WHEN excluded.window_start - window_start >= 3600 THEN 1 ELSE sends + 1 END,
       window_start = CASE WHEN excluded.window_start - window_start >= 3600 THEN excluded.window_start ELSE window_start END
     WHERE excluded.window_start - window_start >= 3600 OR sends < ?`,
    ipHash,
    now,
    NOTICES_PER_HOUR
  );
  if (counted.changes === 0) {
    const row = await db.first<{ window_start: number }>("SELECT window_start FROM notice_ip_sends WHERE ip_hash = ?", ipHash);
    throw TooMany("Too many notices", Math.max(1, (row?.window_start ?? now) + 3600 - now));
  }

  const target = await findTarget(db, notice.location, siteHost);
  const reference = newReference();
  const [stored] = await db.batch([
    {
      sql: `INSERT INTO notices (reference, category, location, target_type, target_id, explanation, name, email, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE (SELECT COUNT(*) FROM notices WHERE created_at > ?) < ?`,
      params: [
        reference, notice.category, notice.location, target?.type ?? null, target?.id ?? null,
        notice.explanation, notice.name ?? null, notice.email ?? null, now,
        now - 86_400, NOTICES_PER_DAY,
      ],
    },
    // Tells every admin, but not again before they have read the last one: a flood rings once.
    {
      sql: `INSERT INTO notifications (user_id, type, message, created_at)
            SELECT u.id, 'legal_notice', 'New legal notices are waiting for an answer.', ? FROM users u
            WHERE u.is_admin = 1 AND EXISTS (SELECT 1 FROM notices WHERE reference = ?)
              AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = u.id AND n.type = 'legal_notice' AND n.read = 0)`,
      params: [now, reference],
    },
  ]);
  if (stored.changes === 0) throw new HttpError(503, "The form is full today");
  return { reference };
}

/** "N-7K3QX9TBWM": 50 random bits, without letters that look like digits. */
function newReference(): string {
  const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  return `N-${[...crypto.getRandomValues(new Uint8Array(10))].map((b) => letters[b % 32]).join("")}`;
}

/** The ids in `/song/12`, `/song/12?track=34` or `/song/12?comment=56` on our own host. */
export function parseLocation(location: string, siteHost: string): { songId: number; part: TargetRef | null } | null {
  const url = new URL(location);
  const id = (s: string | null | undefined) => (s && /^[1-9]\d{0,11}$/.test(s) ? Number(s) : null);
  const songId = id(url.pathname.match(/^\/song\/(\d+)\/?$/)?.[1]);
  if (url.host !== siteHost || !songId) return null;
  for (const type of ["track", "comment"] as const) {
    const partId = id(url.searchParams.get(type));
    if (partId) return { songId, part: { type, id: partId } };
  }
  return { songId, part: null };
}

/** What the link points at. The sender is never told whether we found it. */
async function findTarget(db: Db, location: string, siteHost: string): Promise<TargetRef | null> {
  const at = parseLocation(location, siteHost);
  if (!at) return null;
  if (at.part) {
    const table = at.part.type === "track" ? "tracks" : "comments";
    if (await db.first(`SELECT id FROM ${table} WHERE id = ? AND song_id = ?`, at.part.id, at.songId)) return at.part;
  }
  return (await db.first("SELECT id FROM songs WHERE id = ?", at.songId)) ? { type: "song", id: at.songId } : null;
}

interface NoticeRow {
  id: number;
  reference: string;
  category: string;
  location: string;
  target_type: ReportTargetType | null;
  target_id: number | null;
  explanation: string;
  name: string | null;
  email: string | null;
  created_at: number;
  closed_at: number | null;
  admin_name: string | null;
  outcome: CloseNoticeInput["outcome"] | null;
  answer: string | null;
}

/** Open notices about a child come before all others, then the one waiting longest. */
const OPEN_ORDER = "(n.id - (n.category = 'child') * 1000000000000)";

/**
 * Open notices in that order, or the closed ones, newest first. `last` is the last id of the page
 * before. No rows for anyone but admins.
 */
export async function listNotices(db: Db, adminId: string, closed: boolean, last?: number): Promise<ModerationList<NoticeItem>> {
  const size = closed ? LOG_PAGE : QUEUE_PAGE;
  const rows = await db.all<NoticeRow>(
    `SELECT n.id, n.reference, n.category, n.location, n.target_type, n.target_id, n.explanation, n.name, n.email,
            n.created_at, n.closed_at, n.outcome, n.answer, u.name AS admin_name
     FROM notices n LEFT JOIN users u ON u.id = n.closed_by
     WHERE ${
       closed
         ? "n.closed_at IS NOT NULL AND n.id < ?"
         : `n.closed_at IS NULL AND ${OPEN_ORDER} > COALESCE((SELECT ${OPEN_ORDER} FROM notices n WHERE n.id = ?), -9e15)`
     } AND ${READER_IS_ADMIN}
     ORDER BY ${closed ? "n.id DESC" : OPEN_ORDER} LIMIT ?`,
    last ?? (closed ? NEWEST : 0),
    adminId,
    size + 1
  );
  const refOf = (r: NoticeRow): TargetRef | null => (r.target_type && r.target_id ? { type: r.target_type, id: r.target_id } : null);
  // The link still names the song of a track or comment that is deleted. Its host was checked when it came.
  const songOf = (r: NoticeRow): TargetRef | null => {
    const at = r.target_type && r.target_type !== "song" ? parseLocation(r.location, new URL(r.location).host) : null;
    return at && { type: "song", id: at.songId };
  };
  const targetOf = await loadTargets(db, rows.flatMap((r) => [refOf(r), songOf(r)]).filter((r) => r !== null));
  const targetFor = (r: NoticeRow) => {
    const ref = refOf(r);
    if (!ref) return null;
    const target = publicTarget(targetOf(ref));
    const song = songOf(r);
    return target.exists || !song ? target : { ...target, songIsDown: targetOf(song).isDown };
  };
  return page(
    rows.map((r) => {
      return {
        id: r.id,
        reference: r.reference,
        category: r.category,
        location: r.location,
        explanation: r.explanation,
        name: r.name,
        email: r.email,
        createdAt: r.created_at,
        target: targetFor(r),
        closed: r.closed_at && r.outcome ? { at: r.closed_at, adminName: r.admin_name, outcome: r.outcome, answer: r.answer ?? "" } : null,
      };
    }),
    size
  );
}

/** Close a notice with its outcome. The caller checks requireAdmin(); the trigger checks again. */
export async function closeNotice(
  db: Db,
  adminId: string,
  { id, outcome, answer }: CloseNoticeInput,
  now = Math.floor(Date.now() / 1000)
): Promise<void> {
  let res;
  try {
    res = await db.run(
      "UPDATE notices SET closed_at = ?, closed_by = ?, outcome = ?, answer = ? WHERE id = ? AND closed_at IS NULL",
      now,
      adminId,
      outcome,
      answer,
      id
    );
  } catch (err) {
    if (err instanceof Error && err.message.includes("moderation: admins only")) throw Forbidden("Admins only");
    throw err;
  }
  if (res.changes === 0) throw Conflict("This notice is already closed");
}
