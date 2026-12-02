import { describe, it, expect, vi, beforeEach } from "vitest";
import { HttpError } from "./api-error";

const mockAuth = vi.fn();
vi.mock("./auth", () => ({ auth: () => mockAuth() }));
let reqHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => reqHeaders }));

import { getUserId, isSameOriginRequest, requireUserId } from "./api-auth";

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
