import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MailError, canSendMail, gmailConfig, rawMessage, resetMailTokenCache, sendMail } from "./mail";

const GMAIL = {
  GMAIL_CLIENT_ID: "cid",
  GMAIL_CLIENT_SECRET: "csecret",
  GMAIL_REFRESH_TOKEN: "rtoken",
  GMAIL_SENDER: "sender@example.com",
};
const MSG = { to: "ada@example.com", subject: "Your code: 123456", text: "Your sign-in code is 123456." };

const decode = (raw: string) => Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");

beforeEach(() => resetMailTokenCache());

describe("config", () => {
  it("needs all four Gmail values", () => {
    expect(gmailConfig(GMAIL)).not.toBeNull();
    expect(gmailConfig({ ...GMAIL, GMAIL_REFRESH_TOKEN: " " })).toBeNull();
  });

  it("production without Gmail can't send; dev can (fallback)", () => {
    expect(canSendMail({ NODE_ENV: "production" })).toBe(false);
    expect(canSendMail({ NODE_ENV: "production", ...GMAIL })).toBe(true);
    expect(canSendMail({ NODE_ENV: "development" })).toBe(true);
  });
});

describe("rawMessage", () => {
  it("builds a plain-text RFC 5322 message, base64url", () => {
    const raw = rawMessage("sender@example.com", MSG);
    expect(raw).not.toMatch(/[+/=]/);
    const text = decode(raw);
    expect(text).toContain("From: Cybermusic <sender@example.com>\r\n");
    expect(text).toContain("To: ada@example.com\r\n");
    expect(text).toContain("\r\n\r\nYour sign-in code is 123456.");
  });

  it("refuses header injection", () => {
    expect(() => rawMessage("s@example.com", { ...MSG, to: "a@b.com\r\nBcc: x@y.com" })).toThrow(MailError);
    expect(() => rawMessage("s@example.com", { ...MSG, subject: "Hi\nBcc: x" })).toThrow(MailError);
  });
});

describe("sendMail", () => {
  it("refreshes the token once, then sends through the Gmail API", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.includes("oauth2")) return Response.json({ access_token: "at", expires_in: 3600 });
      return Response.json({ id: "m1" });
    }) as unknown as typeof fetch;

    await sendMail(MSG, GMAIL, fetchFn);
    await sendMail(MSG, GMAIL, fetchFn);
    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1);
    const send = calls.find((c) => c.url.includes("messages/send"))!;
    expect((send.init?.headers as Record<string, string>).authorization).toBe("Bearer at");
    expect(decode(JSON.parse(String(send.init?.body)).raw)).toContain("To: ada@example.com");
    const refresh = String(calls[0].init?.body);
    expect(refresh).toContain("grant_type=refresh_token");
  });

  it("a revoked token is a MailError without the response body", async () => {
    const fetchFn = (async () =>
      Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 })) as unknown as typeof fetch;
    await expect(sendMail(MSG, GMAIL, fetchFn)).rejects.toThrow("gmail token refresh failed: 400 invalid_grant");
  });

  it("a failed send is a MailError", async () => {
    const fetchFn = (async (url: string) =>
      url.includes("oauth2") ? Response.json({ access_token: "at" }) : new Response("", { status: 500 })) as unknown as typeof fetch;
    await expect(sendMail(MSG, GMAIL, fetchFn)).rejects.toThrow("gmail send failed: 500");
  });

  it("dev without Gmail writes to EMAIL_DEV_OUTBOX", async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "outbox-")), "mail.jsonl");
    await sendMail(MSG, { NODE_ENV: "development", EMAIL_DEV_OUTBOX: file });
    const line = JSON.parse(fs.readFileSync(file, "utf8").trim());
    expect(line).toMatchObject(MSG);
  });

  it("production without Gmail refuses", async () => {
    await expect(sendMail(MSG, { NODE_ENV: "production" })).rejects.toThrow(MailError);
  });
});
