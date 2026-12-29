import type { Db } from "@/lib/db";
import { cidsOf } from "@/features/storage/server/unpin";
import type { ActionEntry, ModerationAction, ModerationList, QueueItem, ReportTargetType, TakedownItem } from "../schemas";
import { loadTargets, publicTarget } from "./targets";

/**
 * The admin page's lists (M6.4). D1 has no row-level security, so each statement checks the
 * reader itself: for anyone who is not an admin right now it finds no rows, even if a route
 * forgot requireAdmin().
 */
export const READER_IS_ADMIN = "EXISTS (SELECT 1 FROM users me WHERE me.id = ? AND me.is_admin = 1)";

export const QUEUE_PAGE = 20;
export const LOG_PAGE = 30;
/** Reports shown per target; the count covers all of them. */
export const REPORTS_SHOWN = 10;

interface QueueRow {
  target_type: ReportTargetType;
  target_id: number;
  report_count: number;
  last_report_id: number;
  by_others: number;
  id: number;
  audio_url: string;
  reason: string;
  details: string | null;
  created_at: number;
}

/** Things with open reports, the one waiting longest first. Who reported is not shown. */
export async function listQueue(db: Db, adminId: string): Promise<ModerationList<QueueItem>> {
  const rows = await db.all<QueueRow>(
    `WITH page AS (
       SELECT target_type, target_id, COUNT(*) AS report_count, MIN(id) AS first_id, MAX(id) AS last_report_id,
              MAX(reporter_id IS NOT ?) AS by_others
       FROM reports
       WHERE action_id IS NULL AND ${READER_IS_ADMIN}
       GROUP BY target_type, target_id
       ORDER BY first_id
       LIMIT ?
     ),
     shown AS (
       SELECT p.*, r.id, r.audio_url, r.reason, r.details, r.created_at,
              ROW_NUMBER() OVER (PARTITION BY r.target_type, r.target_id ORDER BY r.id DESC) AS n
       FROM page p
       JOIN reports r ON r.target_type = p.target_type AND r.target_id = p.target_id AND r.action_id IS NULL
     )
     SELECT * FROM shown WHERE n <= ? ORDER BY first_id, id DESC`,
    adminId,
    adminId,
    QUEUE_PAGE + 1,
    REPORTS_SHOWN
  );
  const targetOf = await loadTargets(db, rows.map((r) => ({ type: r.target_type, id: r.target_id })));
  const items = new Map<string, QueueItem>();
  for (const r of rows) {
    const key = `${r.target_type}:${r.target_id}`;
    const target = targetOf({ type: r.target_type, id: r.target_id });
    const item = items.get(key) ?? {
      target: publicTarget(target),
      reportCount: r.report_count,
      reportedByOthers: r.by_others === 1,
      lastReportId: r.last_report_id,
      reports: [],
    };
    item.reports.push({
      id: r.id,
      reason: r.reason,
      details: r.details,
      createdAt: r.created_at,
      audioReplaced: r.target_type === "track" && target.exists && r.audio_url !== (target.audioUrl ?? ""),
    });
    items.set(key, item);
  }
  return page([...items.values()], QUEUE_PAGE);
}

interface ActionRow {
  id: number;
  action: ModerationAction;
  target_type: ReportTargetType;
  target_id: number;
  admin_name: string | null;
  reason: string | null;
  note: string | null;
  created_at: number;
}

const ACTION_COLUMNS =
  "a.id, a.action, a.target_type, a.target_id, u.name AS admin_name, a.reason, a.note, a.created_at";
export const NEWEST = Number.MAX_SAFE_INTEGER;

/** Everything admins did, newest first. */
export async function listLog(db: Db, adminId: string, before = NEWEST): Promise<ModerationList<ActionEntry>> {
  const rows = await db.all<ActionRow>(
    `SELECT ${ACTION_COLUMNS} FROM moderation_actions a LEFT JOIN users u ON u.id = a.admin_id
     WHERE a.id < ? AND ${READER_IS_ADMIN}
     ORDER BY a.id DESC LIMIT ?`,
    before,
    adminId,
    LOG_PAGE + 1
  );
  const targetOf = await loadTargets(db, rows.map((r) => ({ type: r.target_type, id: r.target_id })));
  return page(
    rows.map((r) => entry(r, publicTarget(targetOf({ type: r.target_type, id: r.target_id })))),
    LOG_PAGE
  );
}

/** What is down now, newest first, with how many of its files we still host. */
export async function listTakedowns(db: Db, adminId: string, before = NEWEST): Promise<ModerationList<TakedownItem>> {
  const rows = await db.all<ActionRow & { cids: string | null }>(
    `SELECT ${ACTION_COLUMNS},
            (SELECT group_concat(f.cids, ' ') FROM moderation_actions f
             WHERE f.target_type = d.target_type AND f.target_id = d.target_id AND f.action = 'delete_files') AS cids
     FROM takedowns d JOIN moderation_actions a ON a.id = d.action_id LEFT JOIN users u ON u.id = a.admin_id
     WHERE a.id < ? AND ${READER_IS_ADMIN}
     ORDER BY a.id DESC LIMIT ?`,
    before,
    adminId,
    LOG_PAGE + 1
  );
  const targetOf = await loadTargets(db, rows.map((r) => ({ type: r.target_type, id: r.target_id })));
  const files = rows.map((r) => {
    const { urls } = targetOf({ type: r.target_type, id: r.target_id });
    return [...new Set([...cidsOf(urls), ...splitCids(r.cids)])];
  });
  const hosted = new Set(
    (
      await db.all<{ cid: string }>(
        "SELECT DISTINCT cid FROM uploads WHERE status = 'complete' AND cid IN (SELECT value FROM json_each(?))",
        JSON.stringify(files.flat())
      )
    ).map((r) => r.cid)
  );
  return page(
    rows.map((r, i) => ({
      ...entry(r, publicTarget(targetOf({ type: r.target_type, id: r.target_id }))),
      filesLeft: files[i].filter((cid) => hosted.has(cid)).length,
    })),
    LOG_PAGE
  );
}

export const splitCids = (cids: string | null | undefined) => (cids ?? "").split(" ").filter(Boolean);

const entry = (r: ActionRow, target: ActionEntry["target"]): ActionEntry => ({
  id: r.id,
  action: r.action,
  target,
  adminName: r.admin_name,
  reason: r.reason,
  note: r.note,
  createdAt: r.created_at,
});

/** The queries read one row more than a page, to know whether there is more. */
export const page = <T>(items: T[], size: number): ModerationList<T> => ({ items: items.slice(0, size), more: items.length > size });
