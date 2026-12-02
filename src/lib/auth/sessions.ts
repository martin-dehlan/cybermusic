import type { Db } from "@/lib/db";

/** Session lifetime, shared by the Auth.js JWT (`session.maxAge`) and the registry row. */
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
/** Slide a row's expiry forward at most once per this interval (one write per day per session). */
export const SESSION_REFRESH_S = 24 * 60 * 60;

const now = () => Math.floor(Date.now() / 1000);

function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Register a new session for `userId` (at sign-in) and return its id for the JWT. */
export async function createSession(db: Db, userId: string): Promise<string> {
  const id = newSessionId();
  await db.run("INSERT INTO auth_sessions (id, user_id, expires_at) VALUES (?, ?, ?)", id, userId, now() + SESSION_MAX_AGE_S);
  return id;
}

/**
 * True if `sid` is a live session of `userId`. Slides the expiry while the session is used,
 * like Auth.js does for the JWT itself.
 */
export async function touchSession(db: Db, sid: string, userId: string): Promise<boolean> {
  const row = await db.first<{ expires_at: number }>(
    "SELECT expires_at FROM auth_sessions WHERE id = ? AND user_id = ?",
    sid,
    userId
  );
  const t = now();
  if (!row || row.expires_at <= t) return false;
  if (row.expires_at - t < SESSION_MAX_AGE_S - SESSION_REFRESH_S) {
    await db.run("UPDATE auth_sessions SET expires_at = ? WHERE id = ?", t + SESSION_MAX_AGE_S, sid);
  }
  return true;
}

/** End one session (sign-out). */
export async function revokeSession(db: Db, sid: string): Promise<void> {
  await db.run("DELETE FROM auth_sessions WHERE id = ?", sid);
}

/** End every session of a user ("sign out everywhere", account deletion). Returns how many. */
export async function revokeUserSessions(db: Db, userId: string): Promise<number> {
  const { changes } = await db.run("DELETE FROM auth_sessions WHERE user_id = ?", userId);
  return changes;
}

/** Delete expired rows. */
export async function pruneExpiredSessions(db: Db): Promise<number> {
  const { changes } = await db.run("DELETE FROM auth_sessions WHERE expires_at <= ?", now());
  return changes;
}
