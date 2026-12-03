import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { Forbidden, Unauthorized } from "./api-error";

type HeaderSource = Pick<Headers, "get">;

/**
 * CSRF guard: true unless the browser says this request comes from another site.
 * `Sec-Fetch-Site` is sent by all current browsers; `Origin` covers older ones. A request
 * with neither (curl, server-to-server) carries no ambient browser cookies, so it passes.
 * "same-site" is refused too: other Workers on the same *.workers.dev account subdomain
 * are same-site but not ours.
 */
export function isSameOriginRequest(h: HeaderSource): boolean {
  const site = h.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = h.get("origin");
  if (!origin) return true;
  // Host only, not scheme: just browsers without Sec-Fetch-Site get here, and an http://
  // origin on our exact host would take a network attacker who can do worse anyway.
  const host = h.get("host");
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The signed-in user's id, from the Auth.js session only. Never from a header, query or body:
 * a client-supplied id lets anyone act as anyone. Cross-site requests are treated as anonymous,
 * so a cookie sent along by another site never acts for the user.
 */
export async function getUserId(): Promise<string | null> {
  if (!isSameOriginRequest(await headers())) return null;
  const session = await auth();
  return session?.user?.id ?? null;
}

export async function requireUserId(): Promise<string> {
  if (!isSameOriginRequest(await headers())) throw Forbidden("Cross-site request");
  const id = await getUserId();
  if (!id) throw Unauthorized();
  return id;
}

/**
 * The signed-in user's id, if that user is an admin; 403 otherwise. Read from the database on
 * every call (not from the session), so revoking admin takes effect at once.
 */
export async function requireAdmin(): Promise<string> {
  const userId = await requireUserId();
  const db = await getDb();
  const row = await db.first<{ is_admin: number }>("SELECT is_admin FROM users WHERE id = ?", userId);
  if (row?.is_admin !== 1) throw Forbidden("Admins only");
  return userId;
}
