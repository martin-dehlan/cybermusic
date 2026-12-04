import type { Db } from "@/lib/db";

/** Session lifetime, shared by the Auth.js JWT (`session.maxAge`) and the registry row. */
export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;
/**
 * How recent a sign-in must be for actions that cannot be undone (deleting the account, #105).
 * A stolen or left-open session is usually older than this.
 */
export const REAUTH_MAX_AGE_S = 10 * 60;

/**
 * Whether a session's sign-in time (`signedInAt` in the signed JWT, unix seconds) is recent
 * enough. Missing or malformed counts as old (sessions from before #105 have none); a time more
 * than a minute in the future is refused too.
 */
export function isRecentSignIn(signedInAt: unknown, now: number, maxAgeS = REAUTH_MAX_AGE_S): boolean {
  return (
    typeof signedInAt === "number" &&
    Number.isFinite(signedInAt) &&
    signedInAt <= now + 60 &&
    now - signedInAt <= maxAgeS
  );
}

/** Slide a row's expiry forward at most once per this interval (one write per day per session). */
export const SESSION_REFRESH_S = 24 * 60 * 60;

const now = () => Math.floor(Date.now() / 1000);

function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Register a new session for `userId` (at sign-in, `method` = Auth.js provider id) and return its id for the JWT. Also drops
 * that user's expired rows, so repeated sign-ins don't pile up.
 */
export async function createSession(db: Db, userId: string, method: string): Promise<string> {
  const id = newSessionId();
  const t = now();
  await db.batch([
    { sql: "DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <= ?", params: [userId, t] },
    {
      sql: "INSERT INTO auth_sessions (id, user_id, expires_at, method) VALUES (?, ?, ?, ?)",
      params: [id, userId, t + SESSION_MAX_AGE_S, method],
    },
  ]);
  return id;
}

/**
 * Whether `sid` is a live session of `userId`: "live", "dead", or "unknown" when the lookup
 * itself failed (D1 unavailable). Slides the expiry while the session is used, like Auth.js
 * does for the JWT; a failed slide is logged, not fatal (the row is still valid).
 */
export async function touchSession(db: Db, sid: string, userId: string): Promise<"live" | "dead" | "unknown"> {
  let row: { expires_at: number } | undefined;
  try {
    row = await db.first<{ expires_at: number }>(
      "SELECT expires_at FROM auth_sessions WHERE id = ? AND user_id = ?",
      sid,
      userId
    );
  } catch (err) {
    console.error("[auth] session lookup failed", err);
    return "unknown";
  }
  const t = now();
  if (!row || row.expires_at <= t) return "dead";
  if (row.expires_at - t < SESSION_MAX_AGE_S - SESSION_REFRESH_S) {
    try {
      await db.run("UPDATE auth_sessions SET expires_at = ? WHERE id = ?", t + SESSION_MAX_AGE_S, sid);
    } catch (err) {
      console.error("[auth] session expiry refresh failed", err);
    }
  }
  return "live";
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

/** End the user's sessions that were signed in a given way (e.g. "siwe" after unlinking a wallet). */
export async function revokeUserSessionsByMethod(db: Db, userId: string, method: string): Promise<number> {
  const { changes } = await db.run("DELETE FROM auth_sessions WHERE user_id = ? AND method = ?", userId, method);
  return changes;
}

/** Delete expired rows. */
export async function pruneExpiredSessions(db: Db): Promise<number> {
  const { changes } = await db.run("DELETE FROM auth_sessions WHERE expires_at <= ?", now());
  return changes;
}

/** touchSession, but a db that can't even be opened also counts as "unknown". */
export async function sessionState(
  getDb: () => Promise<Db>,
  sid: string,
  userId: string
): Promise<"live" | "dead" | "unknown"> {
  let db: Db;
  try {
    db = await getDb();
  } catch (err) {
    console.error("[auth] db unavailable for session check", err);
    return "unknown";
  }
  return touchSession(db, sid, userId);
}

/**
 * Whether the JWT survives this check. Only a session known to be dead ends it: "unknown"
 * (a failed lookup) keeps it, or a D1 hiccup would sign users out for good. A revoked cookie
 * can therefore pass while its own lookup fails; writes it attempts need D1 too.
 */
export function keepsToken(state: "live" | "dead" | "unknown"): boolean {
  return state !== "dead";
}
