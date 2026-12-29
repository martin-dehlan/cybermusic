import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { encode } from "next-auth/jwt";

/**
 * Test-only Auth.js secret. playwright.config.ts gives it to the e2e dev server, so the
 * session cookies minted here are valid there and nowhere else.
 */
export const E2E_AUTH_SECRET = "e2e-only-auth-secret-not-used-outside-playwright";
/** Dummy GitHub OAuth app for the e2e server: the login page shows GitHub, and the sign-in
 * redirect can be checked (#96). Never reaches GitHub in a test. */
export const E2E_GITHUB_CLIENT_ID = "e2e-github-client-id";
export const E2E_GITHUB_CLIENT_SECRET = "e2e-github-client-secret";
/** Dummy Google OAuth client for the same checks (#10). Pinned, so the e2e server never uses the real one in .env.
 * The redirect check needs internet access: Auth.js reads Google's discovery document first. */
export const E2E_GOOGLE_CLIENT_ID = "e2e-google-client-id";
export const E2E_GOOGLE_CLIENT_SECRET = "e2e-google-client-secret";

/** Where the e2e server writes the mails it would send (#61; JSON lines, dev fallback of src/lib/mail.ts). */
export const E2E_MAIL_OUTBOX = path.resolve(process.cwd(), "db", "e2e-mail-outbox.jsonl");

/** The e2e server's SQLite file (playwright.config.ts passes it as CYBERMUSIC_DB_PATH). */
export const E2E_DB_PATH = path.resolve(process.cwd(), "db", "e2e-test.sqlite");

const COOKIE = "authjs.session-token"; // http://localhost: no __Secure- prefix

/**
 * Register a session row the way sign-in does (every JWT needs a live auth_sessions row)
 * and return its id. Creates the user if the test made it up.
 */
function registerSession(userId: string): string {
  const db = new Database(E2E_DB_PATH);
  try {
    db.pragma("busy_timeout = 5000");
    db.prepare("INSERT OR IGNORE INTO users (id, name, auth_provider) VALUES (?, 'E2E', 'email')").run(userId);
    const sid = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO auth_sessions (id, user_id, expires_at) VALUES (?, ?, unixepoch() + 3600)").run(sid, userId);
    return sid;
  } finally {
    db.close();
  }
}

/** Give a (test) user an OAuth identity, as a GitHub login would. Creates the user if needed. */
export function addOAuthIdentity(userId: string, providerAccountId: string): void {
  const db = new Database(E2E_DB_PATH);
  try {
    db.pragma("busy_timeout = 5000");
    db.prepare("INSERT OR IGNORE INTO users (id, name, auth_provider) VALUES (?, 'E2E', 'github')").run(userId);
    db.prepare("INSERT INTO user_identities (provider, provider_account_id, user_id) VALUES ('github', ?, ?)").run(
      providerAccountId,
      userId
    );
  } finally {
    db.close();
  }
}

/** Make a (test) user an admin, as scripts/grant-admin.mjs does, or take the role away. */
export function setAdmin(userId: string, admin = true): void {
  const db = new Database(E2E_DB_PATH);
  try {
    db.pragma("busy_timeout = 5000");
    db.prepare("INSERT OR IGNORE INTO users (id, name, auth_provider) VALUES (?, 'E2E admin', 'email')").run(userId);
    db.prepare("UPDATE users SET is_admin = ? WHERE id = ?").run(admin ? 1 : 0, userId);
  } finally {
    db.close();
  }
}

/** `signedInAt` (unix seconds) as sign-in stamps it; default now. An old one tests the re-auth check (#105). */
type SessionOpts = { signedInAt?: number; name?: string };
const nowS = () => Math.floor(Date.now() / 1000);

/** A real Auth.js session cookie for `userId`, for `context.addCookies` in browser tests. */
export async function sessionCookie(userId: string, baseURL: string, opts: SessionOpts = {}) {
  const token = await encode({
    token: { sub: userId, userId, name: opts.name ?? "E2E", sid: registerSession(userId), signedInAt: opts.signedInAt ?? nowS() },
    secret: E2E_AUTH_SECRET,
    salt: COOKIE,
  });
  return { name: COOKIE, value: token, url: baseURL };
}

/** Request headers carrying a real Auth.js session for `userId` (the way a browser would). */
export async function sessionHeaders(
  userId: string,
  extra: Record<string, string> = {},
  opts: SessionOpts = {}
): Promise<Record<string, string>> {
  const token = await encode({
    token: { sub: userId, userId, name: opts.name ?? "E2E", sid: registerSession(userId), signedInAt: opts.signedInAt ?? nowS() },
    secret: E2E_AUTH_SECRET,
    salt: COOKIE,
  });
  return { cookie: `${COOKIE}=${token}`, ...extra };
}

/** Made-up values for /impressum (e2e/legal.spec.ts). */
export const E2E_IMPRESSUM = { name: "Erika Example", address: "Example Street 1, 12345 Example Town" };
