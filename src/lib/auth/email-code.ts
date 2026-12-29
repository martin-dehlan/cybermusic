import { z } from "zod";
import type { Db } from "@/lib/db";

/**
 * Email sign-in with a one-time code (#61). Auth.js's own email provider needs a database
 * adapter, which this app doesn't use (JWT sessions + auth_sessions), so the code lives in
 * D1 (email_login_codes) and a Credentials provider checks it.
 *
 * Limits are in the database, not only in rateLimit(): on Workers that one is approximate, per
 * location and per minute, so it can't stop a spread-out guesser on its own.
 */

export const CODE_TTL_S = 10 * 60;
/** Tries per code, the right one included. 5 guesses at 6 digits = 1 in 200,000. */
export const MAX_ATTEMPTS = 5;
export const RESEND_AFTER_S = 60;
export const SENDS_PER_HOUR = 5;
/** Codes per client IP and hour, any addresses: one client can't drain the daily budget. */
export const IP_SENDS_PER_HOUR = 10;
/** Below Google's ~500 recipients a day for a consumer Gmail account, so it is never flagged. */
export const DAILY_MAIL_CAP = 400;

const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** The address as the account key: trimmed, lower case. null if it isn't one. */
export function normalizeEmail(raw: unknown): string | null {
  const parsed = emailSchema.safeParse(raw);
  // z.email() already refuses whitespace; the check keeps CR/LF out of mail headers for sure.
  if (!parsed.success || /[\r\n]/.test(parsed.data)) return null;
  return parsed.data;
}

export function isCodeFormat(raw: unknown): raw is string {
  return typeof raw === "string" && /^\d{6}$/.test(raw);
}

/** Six random digits, uniform (rejection sampling, no modulo bias). */
export function generateCode(): string {
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return String(buf[0] % 1_000_000).padStart(6, "0");
  }
}

/** Also keys the client IP in other limits (features/moderation/server/notices.ts). */
export async function hmacHex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const codeHash = (secret: string, email: string, code: string) => hmacHex(secret, `email-code:${email}:${code}`);

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type IssueResult =
  | { ok: true; code: string }
  | { ok: false; reason: "too-soon" | "too-many"; retryAfter: number }
  | { ok: false; reason: "budget" };

const utcDay = (now: number) => new Date(now * 1000).toISOString().slice(0, 10);

/**
 * A new code for this address, replacing any earlier one, within the send limits: one a minute
 * and SENDS_PER_HOUR an hour per address, IP_SENDS_PER_HOUR an hour per client IP, and
 * DAILY_MAIL_CAP a day in total. A refusal leaves the live code as it is. The caller mails the
 * code; if that fails it calls voidCode.
 */
export async function issueCode(db: Db, secret: string, email: string, now: number, ip: string): Promise<IssueResult> {
  await db.batch([
    { sql: "DELETE FROM email_login_codes WHERE last_sent_at < ?", params: [now - 86_400] },
    { sql: "DELETE FROM email_code_ip_sends WHERE window_start < ?", params: [now - 86_400] },
  ]);

  // Budget used up: refuse before touching the address's live code.
  const day = utcDay(now);
  const spent = await db.first<{ sent: number }>("SELECT sent FROM mail_budget WHERE day = ?", day);
  if (spent && spent.sent >= DAILY_MAIL_CAP) return { ok: false, reason: "budget" };

  // Counted before the per-address check, on purpose: a client's refused tries (too soon, a
  // failed mail) use its hourly slots too, so hammering one address costs the client as well.
  const ipHash = await hmacHex(secret, `email-code-ip:${ip}`);
  const ipRes = await db.run(
    `INSERT INTO email_code_ip_sends (ip_hash, window_start, sends) VALUES (?, ?, 1)
     ON CONFLICT(ip_hash) DO UPDATE SET
       sends = CASE WHEN excluded.window_start - window_start >= 3600 THEN 1 ELSE sends + 1 END,
       window_start = CASE WHEN excluded.window_start - window_start >= 3600 THEN excluded.window_start ELSE window_start END
     WHERE excluded.window_start - window_start >= 3600 OR sends < ?`,
    ipHash,
    now,
    IP_SENDS_PER_HOUR
  );
  if (ipRes.changes === 0) {
    const row = await db.first<{ window_start: number }>("SELECT window_start FROM email_code_ip_sends WHERE ip_hash = ?", ipHash);
    return { ok: false, reason: "too-many", retryAfter: Math.max(1, (row?.window_start ?? now) + 3600 - now) };
  }

  const code = generateCode();
  const hash = await codeHash(secret, email, code);
  // One statement, so two requests at once can't both pass the per-address limits.
  const res = await db.run(
    `INSERT INTO email_login_codes (email, code_hash, expires_at, attempts, last_sent_at, window_start, window_sends)
     VALUES (?, ?, ?, 0, ?, ?, 1)
     ON CONFLICT(email) DO UPDATE SET
       code_hash = excluded.code_hash,
       expires_at = excluded.expires_at,
       attempts = 0,
       window_sends = CASE WHEN excluded.last_sent_at - window_start >= 3600 THEN 1 ELSE window_sends + 1 END,
       window_start = CASE WHEN excluded.last_sent_at - window_start >= 3600 THEN excluded.last_sent_at ELSE window_start END,
       last_sent_at = excluded.last_sent_at
     WHERE excluded.last_sent_at - last_sent_at >= ?
       AND (excluded.last_sent_at - window_start >= 3600 OR window_sends < ?)`,
    email,
    hash,
    now + CODE_TTL_S,
    now,
    now,
    RESEND_AFTER_S,
    SENDS_PER_HOUR
  );
  if (res.changes === 0) {
    const row = await db.first<{ last_sent_at: number; window_start: number }>(
      "SELECT last_sent_at, window_start FROM email_login_codes WHERE email = ?",
      email
    );
    const soon = row ? RESEND_AFTER_S - (now - row.last_sent_at) : RESEND_AFTER_S;
    if (soon > 0) return { ok: false, reason: "too-soon", retryAfter: soon };
    return { ok: false, reason: "too-many", retryAfter: Math.max(1, (row?.window_start ?? now) + 3600 - now) };
  }

  const budget = await db.first<{ sent: number }>(
    "INSERT INTO mail_budget (day, sent) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET sent = sent + 1 RETURNING sent",
    day
  );
  if (!budget || budget.sent > DAILY_MAIL_CAP) {
    // Lost a race for the last mails of the day: this new code is never sent.
    await voidCode(db, email);
    return { ok: false, reason: "budget" };
  }
  return { ok: true, code };
}

/** The mail didn't go out (or the cap was hit): the code must not work. */
export async function voidCode(db: Db, email: string): Promise<void> {
  await db.run("UPDATE email_login_codes SET expires_at = 0, code_hash = '' WHERE email = ?", email);
}

/**
 * True once for the right code within CODE_TTL_S and MAX_ATTEMPTS tries; then the code is used up.
 * Every try counts before the compare, so parallel guesses can't exceed the limit.
 */
export async function verifyCode(db: Db, secret: string, email: string, code: string, now: number): Promise<boolean> {
  if (!isCodeFormat(code)) return false;
  const row = await db.first<{ code_hash: string }>(
    `UPDATE email_login_codes SET attempts = attempts + 1
     WHERE email = ? AND expires_at > ? AND attempts < ? AND code_hash <> ''
     RETURNING code_hash`,
    email,
    now,
    MAX_ATTEMPTS
  );
  if (!row) return false;
  const hash = await codeHash(secret, email, code);
  if (!sameString(hash, row.code_hash)) return false;
  // Single use: of two requests with the right code, only one clears it.
  const used = await db.run(
    "UPDATE email_login_codes SET expires_at = 0, code_hash = '' WHERE email = ? AND code_hash = ?",
    email,
    row.code_hash
  );
  return used.changes === 1;
}
