import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { memoryDb } from "@/lib/testing/memory-db";
import type { Db } from "@/lib/db";
import {
  REAUTH_MAX_AGE_S,
  isRecentSignIn,
  SESSION_MAX_AGE_S,
  SESSION_REFRESH_S,
  createSession,
  keepsToken,
  pruneExpiredSessions,
  revokeSession,
  revokeUserSessions,
  revokeUserSessionsByMethod,
  sessionState,
  touchSession,
} from "./sessions";

let db: Db;
const expiresOf = async (sid: string) =>
  (await db.first<{ expires_at: number }>("SELECT expires_at FROM auth_sessions WHERE id = ?", sid))?.expires_at;

beforeEach(async () => {
  db = memoryDb();
  await db.run("INSERT INTO users (id, auth_provider) VALUES ('u1', 'siwe'), ('u2', 'siwe')");
});
afterEach(() => vi.useRealTimers());

describe("auth session registry", () => {
  it("a new session is live for its user only", async () => {
    const sid = await createSession(db, "u1", "siwe");
    expect(sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await touchSession(db, sid, "u1")).toBe("live");
    expect(await touchSession(db, sid, "u2")).toBe("dead");
    expect(await touchSession(db, "unknown", "u1")).toBe("dead");
  });

  it("session ids are unique", async () => {
    const ids = new Set(await Promise.all(Array.from({ length: 20 }, () => createSession(db, "u1", "siwe"))));
    expect(ids.size).toBe(20);
  });

  it("revokeSession ends exactly that session", async () => {
    const a = await createSession(db, "u1", "siwe");
    const b = await createSession(db, "u1", "siwe");
    await revokeSession(db, a);
    expect(await touchSession(db, a, "u1")).toBe("dead");
    expect(await touchSession(db, b, "u1")).toBe("live");
  });

  it("revokeUserSessions ends all sessions of one user", async () => {
    const a = await createSession(db, "u1", "siwe");
    const b = await createSession(db, "u1", "siwe");
    const other = await createSession(db, "u2", "siwe");
    expect(await revokeUserSessions(db, "u1")).toBe(2);
    expect(await touchSession(db, a, "u1")).toBe("dead");
    expect(await touchSession(db, b, "u1")).toBe("dead");
    expect(await touchSession(db, other, "u2")).toBe("live");
  });

  it("deleting the user deletes its sessions", async () => {
    const sid = await createSession(db, "u2", "siwe");
    await db.run("DELETE FROM users WHERE id = 'u2'");
    expect(await touchSession(db, sid, "u2")).toBe("dead");
  });

  it("an expired session is dead and pruned", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T00:00:00Z") });
    const sid = await createSession(db, "u1", "siwe");
    vi.setSystemTime(new Date(Date.now() + (SESSION_MAX_AGE_S + 1) * 1000));
    expect(await touchSession(db, sid, "u1")).toBe("dead");
    expect(await pruneExpiredSessions(db)).toBe(1);
  });

  it("a failing lookup is 'unknown', not 'dead'", async () => {
    const broken: Db = { ...db, first: async () => { throw new Error("D1 down"); } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await touchSession(broken, "any", "u1")).toBe("unknown");
  });

  it("a failing expiry refresh keeps the session live", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T00:00:00Z") });
    const sid = await createSession(db, "u1", "siwe");
    vi.setSystemTime(new Date(Date.now() + (SESSION_REFRESH_S + 60) * 1000));
    const broken: Db = { ...db, run: async () => { throw new Error("D1 write failed"); } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await touchSession(broken, sid, "u1")).toBe("live");
  });

  it("a new sign-in drops the user's expired rows", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T00:00:00Z") });
    const old = await createSession(db, "u1", "siwe");
    const other = await createSession(db, "u2", "siwe");
    vi.setSystemTime(new Date(Date.now() + (SESSION_MAX_AGE_S + 1) * 1000));
    await createSession(db, "u1", "siwe");
    expect(await db.first("SELECT 1 FROM auth_sessions WHERE id = ?", old)).toBeUndefined();
    expect(await db.first("SELECT 1 FROM auth_sessions WHERE id = ?", other)).toBeDefined();
  });

  it("slides the expiry at most once per refresh interval", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-01T00:00:00Z") });
    const sid = await createSession(db, "u1", "siwe");
    const first = await expiresOf(sid);

    vi.setSystemTime(new Date(Date.now() + (SESSION_REFRESH_S - 60) * 1000));
    await touchSession(db, sid, "u1");
    expect(await expiresOf(sid)).toBe(first);

    vi.setSystemTime(new Date(Date.now() + 120 * 1000));
    await touchSession(db, sid, "u1");
    expect(await expiresOf(sid)).toBe(first! + SESSION_REFRESH_S + 60);
  });

  it("keeps the token unless the session is known dead (D1 errors never sign out)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sid = await createSession(db, "u1", "siwe");
    expect(keepsToken(await sessionState(async () => db, sid, "u1"))).toBe(true);
    await revokeSession(db, sid);
    expect(keepsToken(await sessionState(async () => db, sid, "u1"))).toBe(false);

    const dbDown = async (): Promise<Db> => { throw new Error("no D1 binding"); };
    expect(await sessionState(dbDown, sid, "u1")).toBe("unknown");
    expect(keepsToken(await sessionState(dbDown, sid, "u1"))).toBe(true);
  });

  it("revokeUserSessionsByMethod ends only that user's sessions of that sign-in method", async () => {
    const wallet = await createSession(db, "u1", "siwe");
    const github = await createSession(db, "u1", "github");
    const otherUser = await createSession(db, "u2", "siwe");
    expect(await revokeUserSessionsByMethod(db, "u1", "siwe")).toBe(1);
    expect(await touchSession(db, wallet, "u1")).toBe("dead");
    expect(await touchSession(db, github, "u1")).toBe("live");
    expect(await touchSession(db, otherUser, "u2")).toBe("live");
  });
});

describe("isRecentSignIn (#105)", () => {
  const now = 1_800_000_000;
  it("accepts a sign-in within the window, up to its edge", () => {
    expect(isRecentSignIn(now, now)).toBe(true);
    expect(isRecentSignIn(now - REAUTH_MAX_AGE_S, now)).toBe(true);
  });
  it("refuses an older sign-in", () => {
    expect(isRecentSignIn(now - REAUTH_MAX_AGE_S - 1, now)).toBe(false);
  });
  it("refuses a missing or malformed time (sessions from before #105)", () => {
    for (const v of [undefined, null, "1800000000", NaN, Infinity]) expect(isRecentSignIn(v, now)).toBe(false);
  });
  it("refuses a time more than a minute in the future", () => {
    expect(isRecentSignIn(now + 60, now)).toBe(true);
    expect(isRecentSignIn(now + 61, now)).toBe(false);
  });
});
