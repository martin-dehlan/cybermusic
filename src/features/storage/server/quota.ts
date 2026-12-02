import type { Db } from "@/lib/db";
import { HttpError } from "@/lib/api-error";
import { Sentry } from "@/lib/sentry";
import type { StorageUsage } from "../schemas";

const MB = 1024 * 1024;
const DAY = 24 * 60 * 60;
/** How long a signed upload URL stays valid. Enough for a 25 MB upload on a slow line. */
export const UPLOAD_URL_TTL_SECONDS = 5 * 60;
/** A pending upload holds its size until its URL (plus the completion grace) runs out. */
export const RESERVATION_SECONDS_AFTER_EXPIRY = 10 * 60;

/** Pending rows with expires_at above this still hold their bytes (bare column: index-friendly). */
const holdCutoff = (now: number) => now - RESERVATION_SECONDS_AFTER_EXPIRY;

function envMb(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v * MB : fallback * MB;
}

/**
 * Limits. Pinata Free is about 1 GB in total (#1, free-tier.md), shared by every user;
 * audio is ~0.7 MB per minute after compression (#24), so 50 MB is over an hour per user.
 */
export function storageLimits() {
  return {
    userQuotaBytes: envMb("STORAGE_USER_QUOTA_MB", 50),
    budgetBytes: envMb("PINATA_BUDGET_MB", 1000),
    alertRatio: 0.8,
  };
}

// Bytes a user holds: completed uploads plus pending ones whose URL can still be used.
const USER_USED_SQL = `
  SELECT COALESCE(SUM(CASE WHEN status = 'complete' THEN size ELSE 0 END), 0) AS used,
         COALESCE(SUM(CASE WHEN status = 'pending' THEN max_bytes ELSE 0 END), 0) AS reserved
  FROM uploads
  WHERE user_id = ? AND (status = 'complete' OR expires_at > ?)`;

const GLOBAL_USED_SQL = `
  SELECT COALESCE(SUM(CASE WHEN status = 'complete' THEN size ELSE max_bytes END), 0) AS total
  FROM uploads
  WHERE status = 'complete' OR expires_at > ?`;

export async function userUsage(db: Db, userId: string, now: number): Promise<StorageUsage> {
  const row = await db.first<{ used: number; reserved: number }>(USER_USED_SQL, userId, holdCutoff(now));
  return {
    usedBytes: row?.used ?? 0,
    reservedBytes: row?.reserved ?? 0,
    quotaBytes: storageLimits().userQuotaBytes,
  };
}

export async function globalUsage(db: Db, now: number): Promise<number> {
  const row = await db.first<{ total: number }>(GLOBAL_USED_SQL, holdCutoff(now));
  return row?.total ?? 0;
}

/**
 * Insert the pending upload only if it fits the user's quota, in one statement, so two
 * uploads signed at the same moment cannot both squeeze past the limit.
 * Returns false when the quota would be exceeded.
 */
export async function reserveUpload(
  db: Db,
  row: { id: string; userId: string; kind: string; mimeType: string; maxBytes: number; expiresAt: number },
  now: number
): Promise<boolean> {
  const { userQuotaBytes } = storageLimits();
  const { changes } = await db.run(
    `INSERT INTO uploads (id, user_id, kind, mime_type, max_bytes, status, expires_at, created_at)
     SELECT ?, ?, ?, ?, ?, 'pending', ?, ?
     WHERE (
       SELECT COALESCE(SUM(CASE WHEN status = 'complete' THEN size ELSE max_bytes END), 0)
       FROM uploads
       WHERE user_id = ? AND (status = 'complete' OR expires_at > ?)
     ) + ? <= ?`,
    row.id,
    row.userId,
    row.kind,
    row.mimeType,
    row.maxBytes,
    row.expiresAt,
    now,
    row.userId,
    holdCutoff(now),
    row.maxBytes,
    userQuotaBytes
  );
  return changes === 1;
}

/**
 * Global budget gate, before signing. Refuses new uploads once the budget is used up and
 * raises an alert (Sentry warning + log, at most once a day per level) from 80%.
 */
export async function checkBudget(db: Db, incomingBytes: number, now: number): Promise<void> {
  const { budgetBytes, alertRatio } = storageLimits();
  const used = await globalUsage(db, now);
  const after = used + incomingBytes;

  if (after > budgetBytes) {
    await alertOnce(db, "full", used, budgetBytes, now);
    throw new HttpError(507, "Storage is full right now. Please try again later.");
  }
  if (after >= budgetBytes * alertRatio) await alertOnce(db, "warn", after, budgetBytes, now);
}

async function alertOnce(db: Db, level: "warn" | "full", used: number, budget: number, now: number) {
  // One statement: two uploads signed at the same moment send one alert, not two.
  const { changes } = await db.run(
    `INSERT INTO storage_alerts (level, used_bytes, budget_bytes, created_at)
     SELECT ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM storage_alerts WHERE level = ? AND created_at > ?)`,
    level,
    used,
    budget,
    now,
    level,
    now - DAY
  );
  if (changes !== 1) return;
  const pct = Math.round((used / budget) * 100);
  const msg = `[storage] Pinata budget ${level === "full" ? "exhausted" : "at " + pct + "%"}: ${Math.round(used / MB)} of ${Math.round(budget / MB)} MB`;
  console.warn(msg);
  if (process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN)
    Sentry.captureMessage(msg, { level: level === "full" ? "error" : "warning", tags: { alert: "storage-budget" } });
}

/** The cid inside an IPFS gateway URL or ipfs:// URI, or null. */
export function cidFromUrl(url: string): string | null {
  const m = /^ipfs:\/\/([^/?#]+)/.exec(url) ?? /\/ipfs\/([^/?#]+)/.exec(url);
  return m ? m[1] : null;
}

/** True when `url` points at a file this user uploaded through /api/uploads (of this kind). */
export async function ownsUpload(db: Db, userId: string, url: string, kind: string): Promise<boolean> {
  const cid = cidFromUrl(url);
  if (!cid) return false;
  const row = await db.first(
    "SELECT 1 FROM uploads WHERE cid = ? AND user_id = ? AND kind = ? AND status = 'complete' LIMIT 1",
    cid,
    userId,
    kind
  );
  return !!row;
}
