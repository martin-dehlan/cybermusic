import { describe, it, expect, vi, beforeEach } from "vitest";
import { HttpError } from "./api-error";

const mockAuth = vi.fn();
vi.mock("./auth", () => ({ auth: () => mockAuth() }));

import { getUserId, requireUserId } from "./api-auth";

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
