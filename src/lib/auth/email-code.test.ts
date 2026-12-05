import { describe, it, expect, beforeEach, vi } from "vitest";
import { memoryDb } from "@/lib/testing/memory-db";
import type { Db } from "@/lib/db";
import {
  CODE_TTL_S,
  DAILY_MAIL_CAP,
  IP_SENDS_PER_HOUR,
  MAX_ATTEMPTS,
  RESEND_AFTER_S,
  SENDS_PER_HOUR,
  generateCode,
  isCodeFormat,
  issueCode,
  normalizeEmail,
  verifyCode,
  voidCode,
} from "./email-code";

const SECRET = "test-secret";
const T0 = 1_800_000_000;
const A = "ada@example.com";
const IP = "198.51.100.7";
let db: Db;

async function issue(email = A, now = T0): Promise<string> {
  const r = await issueCode(db, SECRET, email, now, IP);
  if (!r.ok) throw new Error(`not issued: ${r.reason}`);
  return r.code;
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

beforeEach(() => {
  db = memoryDb();
});

describe("normalizeEmail / isCodeFormat / generateCode", () => {
  it("trims and lower-cases, refuses non-addresses and header injection", () => {
    expect(normalizeEmail("  Ada@Example.COM ")).toBe(A);
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizeEmail("a@b.com\r\nBcc: x@y.com")).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
    expect(normalizeEmail("a".repeat(250) + "@b.com")).toBeNull();
  });

  it("codes are six digits", () => {
    for (let i = 0; i < 200; i++) expect(isCodeFormat(generateCode())).toBe(true);
    expect(isCodeFormat("12345")).toBe(false);
    expect(isCodeFormat("12345a")).toBe(false);
    expect(isCodeFormat(123456)).toBe(false);
  });
});

describe("issueCode / verifyCode", () => {
  it("the right code signs in once, and the code is not stored in clear", async () => {
    const code = await issue();
    const row = await db.first<{ code_hash: string }>("SELECT code_hash FROM email_login_codes WHERE email = ?", A);
    expect(row?.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.code_hash).not.toContain(code);

    expect(await verifyCode(db, SECRET, A, code, T0 + 1)).toBe(true);
    expect(await verifyCode(db, SECRET, A, code, T0 + 2)).toBe(false);
  });

  it("a code is bound to its address and to the secret", async () => {
    const code = await issue();
    expect(await verifyCode(db, SECRET, "eve@example.com", code, T0 + 1)).toBe(false);
    expect(await verifyCode(db, "other-secret", A, code, T0 + 1)).toBe(false);
    expect(await verifyCode(db, SECRET, A, code, T0 + 1)).toBe(true);
  });

  it("expires after CODE_TTL_S", async () => {
    const code = await issue();
    expect(await verifyCode(db, SECRET, A, code, T0 + CODE_TTL_S)).toBe(false);
  });

  it(`is void after ${MAX_ATTEMPTS} tries, even for the right code`, async () => {
    const code = await issue();
    for (let i = 0; i < MAX_ATTEMPTS; i++) expect(await verifyCode(db, SECRET, A, wrong(code), T0 + 1)).toBe(false);
    expect(await verifyCode(db, SECRET, A, code, T0 + 1)).toBe(false);
  });

  it("the right code still works on the last allowed try", async () => {
    const code = await issue();
    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) await verifyCode(db, SECRET, A, wrong(code), T0 + 1);
    expect(await verifyCode(db, SECRET, A, code, T0 + 1)).toBe(true);
  });

  it("parallel guesses can't exceed the try limit", async () => {
    const code = await issue();
    const guesses = Array.from({ length: 20 }, () => verifyCode(db, SECRET, A, wrong(code), T0 + 1));
    await Promise.all(guesses);
    const row = await db.first<{ attempts: number }>("SELECT attempts FROM email_login_codes WHERE email = ?", A);
    expect(row?.attempts).toBe(MAX_ATTEMPTS);
  });

  it("a new code replaces the old one and resets the tries", async () => {
    const first = await issue();
    await verifyCode(db, SECRET, A, wrong(first), T0 + 1);
    const second = await issue(A, T0 + RESEND_AFTER_S);
    expect(await verifyCode(db, SECRET, A, first, T0 + RESEND_AFTER_S + 1)).toBe(first === second);
    if (first !== second) expect(await verifyCode(db, SECRET, A, second, T0 + RESEND_AFTER_S + 1)).toBe(true);
  });

  it("voidCode makes the code useless (mail failed)", async () => {
    const code = await issue();
    await voidCode(db, A);
    expect(await verifyCode(db, SECRET, A, code, T0 + 1)).toBe(false);
  });

  it("refuses a malformed code without counting a try", async () => {
    await issue();
    expect(await verifyCode(db, SECRET, A, "abc", T0 + 1)).toBe(false);
    const row = await db.first<{ attempts: number }>("SELECT attempts FROM email_login_codes WHERE email = ?", A);
    expect(row?.attempts).toBe(0);
  });
});

describe("send limits", () => {
  it("one code a minute per address", async () => {
    await issue();
    const r = await issueCode(db, SECRET, A, T0 + 10, IP);
    expect(r).toEqual({ ok: false, reason: "too-soon", retryAfter: RESEND_AFTER_S - 10 });
    expect((await issueCode(db, SECRET, "bob@example.com", T0 + 10, IP)).ok).toBe(true);
  });

  it(`${SENDS_PER_HOUR} codes an hour per address, then a new window`, async () => {
    for (let i = 0; i < SENDS_PER_HOUR; i++) await issue(A, T0 + i * RESEND_AFTER_S);
    const t = T0 + SENDS_PER_HOUR * RESEND_AFTER_S;
    const r = await issueCode(db, SECRET, A, t, IP);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("too-many");
    expect((await issueCode(db, SECRET, A, T0 + 3600, IP)).ok).toBe(true);
  });

  it("a refused request leaves the live code working", async () => {
    const code = await issue();
    await issueCode(db, SECRET, A, T0 + 5, IP);
    expect(await verifyCode(db, SECRET, A, code, T0 + 6)).toBe(true);
  });

  it(`stops at ${DAILY_MAIL_CAP} mails a UTC day; the next day has its own budget`, async () => {
    const day = new Date(T0 * 1000).toISOString().slice(0, 10);
    await db.run("INSERT INTO mail_budget (day, sent) VALUES (?, ?)", day, DAILY_MAIL_CAP);
    expect(await issueCode(db, SECRET, A, T0, IP)).toEqual({ ok: false, reason: "budget" });
    expect((await issueCode(db, SECRET, A, T0 + 86_400, IP)).ok).toBe(true);
  });

  it("a budget refusal leaves the address's live code working", async () => {
    const code = await issue();
    const day = new Date(T0 * 1000).toISOString().slice(0, 10);
    await db.run("UPDATE mail_budget SET sent = ? WHERE day = ?", DAILY_MAIL_CAP, day);
    expect(await issueCode(db, SECRET, A, T0 + RESEND_AFTER_S, IP)).toEqual({ ok: false, reason: "budget" });
    expect(await verifyCode(db, SECRET, A, code, T0 + RESEND_AFTER_S + 1)).toBe(true);
  });

  it(`${IP_SENDS_PER_HOUR} codes an hour per client IP, any addresses; other IPs unaffected`, async () => {
    for (let i = 0; i < IP_SENDS_PER_HOUR; i++) await issue(`u${i}@example.com`, T0 + i);
    const r = await issueCode(db, SECRET, "next@example.com", T0 + 20, IP);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("too-many");
    expect((await issueCode(db, SECRET, "next@example.com", T0 + 20, "203.0.113.9")).ok).toBe(true);
    expect((await issueCode(db, SECRET, "later@example.com", T0 + 3600, IP)).ok).toBe(true);
    // Stored only as an HMAC.
    const rows = await db.all<{ ip_hash: string }>("SELECT ip_hash FROM email_code_ip_sends");
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.ip_hash))).toBe(true);
  });

  it("prunes rows older than a day", async () => {
    await issue("old@example.com", T0);
    await issue(A, T0 + 86_401);
    expect(await db.first("SELECT 1 FROM email_login_codes WHERE email = 'old@example.com'")).toBeUndefined();
  });
});

describe("generateCode randomness source", () => {
  it("uses crypto.getRandomValues", () => {
    const spy = vi.spyOn(crypto, "getRandomValues");
    generateCode();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});
