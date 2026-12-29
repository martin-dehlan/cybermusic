import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { memoryDb } from "@/lib/testing/memory-db";
import { NOTICE_BODY_MAX } from "@/features/moderation/schemas";

const mockAuth = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: () => mockAuth() }));
let reqHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => reqHeaders }));
let testDb = memoryDb();
vi.mock("@/lib/db", async (original) => ({ ...(await original<typeof import("@/lib/db")>()), getDb: async () => testDb }));

import { POST } from "./route";
import { GET as statements } from "../statements/route";
import { POST as close } from "../admin/notices/route";

const notice = {
  category: "copyright",
  location: "http://app.example/song/1",
  explanation: "This is my recording from 2024.",
  name: "Cy",
  email: "cy@example.com",
  goodFaith: true,
};
let ip = 0;
const send = (body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new NextRequest("http://app.example/api/notices", {
      method: "POST",
      headers: { host: "app.example", "content-type": "application/json", "x-forwarded-for": `198.51.100.${ip}`, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    undefined
  );
const stored = async () => (await testDb.first<{ n: number }>("SELECT COUNT(*) AS n FROM notices"))!.n;

beforeEach(async () => {
  ip++;
  vi.stubEnv("NEXTAUTH_SECRET", "test-secret");
  mockAuth.mockResolvedValue(null);
  reqHeaders = new Headers({ host: "app.example", "sec-fetch-site": "same-origin" });
  testDb = memoryDb();
  await testDb.run("INSERT INTO users (id, auth_provider, is_admin) VALUES ('ada', 'email', 0), ('root', 'email', 1)");
});

describe("POST /api/notices", () => {
  it("works without an account and answers with the number only", async () => {
    const res = await send(notice);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ reference: expect.stringMatching(/^N-/) });
    expect(await stored()).toBe(1);
  });

  it.each([
    ["another site", notice, { "sec-fetch-site": "cross-site" }, 403],
    ["a form post", "category=copyright", { "content-type": "application/x-www-form-urlencoded" }, 415],
    ["an upload", "x", { "content-type": "multipart/form-data; boundary=x" }, 415],
    ["too much text", { ...notice, explanation: "x".repeat(NOTICE_BODY_MAX) }, {}, 413],
    ["broken JSON", "{", {}, 400],
    ["an unknown field", { ...notice, targetId: 1 }, {}, 400],
    ["a missing field", { ...notice, email: "" }, {}, 400],
  ])("refuses %s", async (_name, body, headers, status) => {
    expect((await send(body, headers as Record<string, string>)).status).toBe(status);
    expect(await stored()).toBe(0);
  });

  it("stops a sender who sends too many, with when to try again", async () => {
    const all = [];
    for (let i = 0; i < 6; i++) all.push(await send(notice));
    expect(all.map((r) => r.status)).toEqual([201, 201, 201, 201, 201, 429]);
    expect(Number(all[5].headers.get("retry-after"))).toBeGreaterThan(3000);
  });
});

describe("POST /api/admin/notices", () => {
  const post = (body: unknown) => close(new NextRequest("http://app.example/api/admin/notices", { method: "POST", body: JSON.stringify(body) }), undefined);
  const decision = { id: 1, outcome: "kept", answer: "The licence allows it." };

  it.each([
    [null, 401],
    ["ada", 403],
  ])("%s gets nothing", async (who, status) => {
    await send(notice);
    mockAuth.mockResolvedValue(who && { user: { id: who } });
    expect((await post(decision)).status).toBe(status);
    expect(await testDb.first("SELECT closed_at FROM notices")).toEqual({ closed_at: null });
  });

  it("an admin closes a notice once", async () => {
    await send(notice);
    mockAuth.mockResolvedValue({ user: { id: "root" } });
    expect((await post({ ...decision, answer: " " })).status).toBe(400);
    expect((await post(decision)).status).toBe(200);
    expect((await post(decision)).status).toBe(409);
  });
});

describe("GET /api/statements", () => {
  const get = () => statements(new NextRequest("http://app.example/api/statements?userId=root"), undefined);
  it("needs a session and is never cached", async () => {
    expect((await get()).status).toBe(401);
    mockAuth.mockResolvedValue({ user: { id: "ada" } });
    const res = await get();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ items: [], more: false });
  });
});
