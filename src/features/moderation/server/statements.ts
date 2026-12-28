import type { Db } from "@/lib/db";
import type { Ground, ModerationList, StatementItem } from "../schemas";
import { page } from "./lists";

export const STATEMENTS_PAGE = 50;

/** The statements of reasons of one user, newest first (M6.5). `userId` is the session's. */
export async function listStatements(db: Db, userId: string): Promise<ModerationList<StatementItem>> {
  const rows = await db.all<{
    action_id: number;
    what: string;
    quote: string | null;
    reason: string;
    ground: Ground;
    basis: string;
    facts: string;
    source: "notice" | "own";
    created_at: number;
    in_force: number;
    files_deleted: number;
  }>(
    // Files are only deleted while something is down: those between this takedown and its restore count.
    `SELECT s.action_id, s.what, s.quote, s.reason, s.ground, s.basis, s.facts, s.source, s.created_at,
            EXISTS (SELECT 1 FROM takedowns d WHERE d.action_id = s.action_id) AS in_force,
            EXISTS (
              SELECT 1 FROM moderation_actions f
              WHERE f.target_type = a.target_type AND f.target_id = a.target_id AND f.action = 'delete_files' AND f.id > a.id
                AND NOT EXISTS (SELECT 1 FROM moderation_actions r
                                WHERE r.target_type = a.target_type AND r.target_id = a.target_id AND r.action = 'restore'
                                  AND r.id > a.id AND r.id < f.id)
            ) AS files_deleted
     FROM statements s JOIN moderation_actions a ON a.id = s.action_id
     WHERE s.user_id = ? ORDER BY s.action_id DESC LIMIT ?`,
    userId,
    STATEMENTS_PAGE + 1
  );
  return page(
    rows.map((r) => ({
      id: r.action_id,
      what: r.what,
      quote: r.quote,
      reason: r.reason,
      ground: r.ground,
      basis: r.basis,
      facts: r.facts,
      source: r.source,
      inForce: r.in_force === 1,
      filesDeleted: r.files_deleted === 1,
      createdAt: r.created_at,
    })),
    STATEMENTS_PAGE
  );
}
