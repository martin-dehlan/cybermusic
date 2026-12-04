import { describe, it, expect, vi, beforeEach } from "vitest";
import { HttpError } from "./api-error";
import { memoryDb } from "./testing/memory-db";

const mockAuth = vi.fn();
vi.mock("./auth", () => ({ auth: () => mockAuth() }));
let reqHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => reqHeaders }));
const testDb = memoryDb();
vi.mock("./db", () => ({ getDb: async () => testDb }));

import { getUserId, isSameOriginRequest, requireAdmin, requireRecentSignIn, requireUserId } from "./api-auth";

beforeEach(() => {
  reqHeaders = new Headers({ host: "app.example", "sec-fetch-site": "same-origin" });
});

describe("getUserId", () => {
  beforeEach(() => mockAuth.mockReset());

  it("returns the session user id", async () => {
    mockAuth.mockResolvedValue({ user: { id: "session-user-1" } });
    expect(await getUserId()).toBe("session-user-1");
  });

  it("returns null without a session", async () => {
    mockAuth.mockResolvedValue(null);
    expect(await getUserId()).toBeNull();
  });

  it("returns null for a session without a user id", async () => {
    mockAuth.mockResolvedValue({ user: {} });
    expect(await getUserId()).toBeNull();
  });

  it("takes no request: a client-supplied id (old x-user-id header) can never reach it", () => {
    expect(getUserId.length).toBe(0);
    expect(requireUserId.length).toBe(0);
  });
});

describe("requireUserId", () => {
  beforeEach(() => mockAuth.mockReset());

  it("returns the id when logged in", async () => {
    mockAuth.mockResolvedValue({ user: { id: "u1" } });
    expect(await requireUserId()).toBe("u1");
  });

  it("throws 401 without a session", async () => {
    mockAuth.mockResolvedValue(null);
    await expect(requireUserId()).rejects.toMatchObject({ status: 401 });
    await expect(requireUserId()).rejects.toBeInstanceOf(HttpError);
  });
});

describe("requireRecentSignIn (#105)", () => {
  beforeEach(() => mockAuth.mockReset());
  const nowS = () => Math.floor(Date.now() / 1000);

  it("returns the id for a sign-in in the last 10 minutes", async () => {
    mockAuth.mockResolvedValue({ user: { id: "u1" }, signedInAt: nowS() - 60 });
    expect(await requireRecentSignIn()).toBe("u1");
  });

  it("throws 403 with details.reauth for an older sign-in, or none", async () => {
    for (const signedInAt of [nowS() - 11 * 60, undefined]) {
      mockAuth.mockResolvedValue({ user: { id: "u1" }, signedInAt });
      await expect(requireRecentSignIn()).rejects.toMatchObject({ status: 403, details: { reauth: true } });
    }
  });

  it("throws 401 without a session and 403 cross-site", async () => {
    mockAuth.mockResolvedValue(null);
    await expect(requireRecentSignIn()).rejects.toMatchObject({ status: 401 });
    reqHeaders = new Headers({ host: "app.example", "sec-fetch-site": "cross-site" });
    mockAuth.mockResolvedValue({ user: { id: "u1" }, signedInAt: nowS() });
    await expect(requireRecentSignIn()).rejects.toMatchObject({ status: 403 });
  });
});

describe("isSameOriginRequest (CSRF)", () => {
  const h = (init: Record<string, string>) => new Headers({ host: "app.example", ...init });

  it("trusts Sec-Fetch-Site first", () => {
    expect(isSameOriginRequest(h({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameOriginRequest(h({ "sec-fetch-site": "none" }))).toBe(true);
    expect(isSameOriginRequest(h({ "sec-fetch-site": "cross-site" }))).toBe(false);
    // another Worker on the same *.workers.dev account subdomain
    expect(isSameOriginRequest(h({ "sec-fetch-site": "same-site" }))).toBe(false);
    // Sec-Fetch-Site wins over a matching Origin
    expect(isSameOriginRequest(h({ "sec-fetch-site": "cross-site", origin: "https://app.example" }))).toBe(false);
  });

  it("falls back to Origin vs Host", () => {
    expect(isSameOriginRequest(h({ origin: "https://app.example" }))).toBe(true);
    expect(isSameOriginRequest(h({ origin: "https://evil.example" }))).toBe(false);
    expect(isSameOriginRequest(h({ origin: "null" }))).toBe(false);
    expect(isSameOriginRequest(new Headers({ origin: "https://app.example" }))).toBe(false);
  });

  it("lets non-browser requests through (no ambient cookies to abuse)", () => {
    expect(isSameOriginRequest(h({}))).toBe(true);
  });
});

describe("identity on cross-site requests", () => {
  beforeEach(() => {
    mockAuth.mockReset();
    mockAuth.mockResolvedValue({ user: { id: "victim" } });
    reqHeaders = new Headers({ host: "app.example", "sec-fetch-site": "cross-site" });
  });

  it("getUserId treats them as anonymous", async () => {
    expect(await getUserId()).toBeNull();
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("requireUserId refuses them with 403", async () => {
    await expect(requireUserId()).rejects.toMatchObject({ status: 403 });
  });
});

describe("requireAdmin", () => {
  beforeEach(async () => {
    mockAuth.mockReset();
    await testDb.run("DELETE FROM users");
    await testDb.run("INSERT INTO users (id, auth_provider, is_admin) VALUES ('admin', 'github', 1), ('member', 'github', 0)");
  });

  it("returns the id of an admin", async () => {
    mockAuth.mockResolvedValue({ user: { id: "admin" } });
    expect(await requireAdmin()).toBe("admin");
  });

  it("refuses a signed-in non-admin with 403", async () => {
    mockAuth.mockResolvedValue({ user: { id: "member" } });
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 });
  });

  it("refuses an anonymous request with 401", async () => {
    mockAuth.mockResolvedValue(null);
    await expect(requireAdmin()).rejects.toMatchObject({ status: 401 });
  });

  it("reads the flag at call time: revoking admin takes effect at once", async () => {
    mockAuth.mockResolvedValue({ user: { id: "admin" } });
    await testDb.run("UPDATE users SET is_admin = 0 WHERE id = 'admin'");
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 });
  });

  it("is new users' default: nobody is admin unless granted", async () => {
    await testDb.run("INSERT INTO users (id, auth_provider) VALUES ('fresh', 'siwe')");
    mockAuth.mockResolvedValue({ user: { id: "fresh" } });
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 });
  });
});
