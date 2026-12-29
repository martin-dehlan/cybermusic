import { v4 as uuidv4 } from "uuid";
import type { Db } from "@/lib/db";
import { cleanName } from "@/lib/schemas";
import { isUniqueViolation } from "./siwe";

/**
 * The app user for an OAuth account (GitHub, Google) or an email address proven by a
 * one-time code (provider "email", #61). Creates the user on first login. An OAuth provider's
 * email is not stored or used to merge accounts: an unverified email match across providers
 * would allow account takeover. So an email-code login and a GitHub login with the same
 * address are two accounts.
 */
export async function resolveOAuthUser(
  db: Db,
  provider: string,
  providerAccountId: string,
  name: string | null | undefined
): Promise<string> {
  const find = () =>
    db.first<{ user_id: string }>(
      "SELECT user_id FROM user_identities WHERE provider = ? AND provider_account_id = ?",
      provider,
      providerAccountId
    );

  const existing = await find();
  if (existing) return existing.user_id;

  const id = uuidv4();
  try {
    await db.batch([
      { sql: "INSERT INTO users (id, name, auth_provider) VALUES (?, ?, ?)", params: [id, cleanName(name), provider] },
      {
        sql: "INSERT INTO user_identities (provider, provider_account_id, user_id) VALUES (?, ?, ?)",
        params: [provider, providerAccountId, id],
      },
    ]);
    return id;
  } catch (err) {
    // Two first logins at once: the other one won; use its user.
    if (!isUniqueViolation(err)) throw err;
    const winner = await find();
    if (!winner) throw err;
    return winner.user_id;
  }
}

/** The app user for a wallet address, created on first SIWE sign-in. */
export async function resolveWalletUser(db: Db, address: string): Promise<{ id: string; name: string | null }> {
  const find = () => db.first<{ id: string; name: string | null }>("SELECT id, name FROM users WHERE address = ?", address);
  const existing = await find();
  if (existing) return existing;

  const id = uuidv4();
  try {
    await db.run("INSERT INTO users (id, address, auth_provider) VALUES (?, ?, 'siwe')", id, address);
    return { id, name: null };
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const winner = await find();
    if (!winner) throw err;
    return winner;
  }
}

/**
 * Whether the user can still sign in without their wallet: an OAuth identity or an email
 * address for one-time codes (#61, also a user_identities row).
 */
export async function hasNonWalletSignIn(db: Db, userId: string): Promise<boolean> {
  return !!(await db.first("SELECT 1 FROM user_identities WHERE user_id = ? LIMIT 1", userId));
}
