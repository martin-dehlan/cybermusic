import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { memoryDb } from "@/lib/testing/memory-db";

const mockAuth = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: () => mockAuth() }));
let reqHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: async () => reqHeaders }));
let testDb = memoryDb();
vi.mock("@/lib/db", async (original) => ({ ...(await original<typeof import("@/lib/db")>()), getDb: async () => testDb }));

import { GET, POST } from "./route";

const URL_ = "http://app.example/api/admin/moderation";
const get = (query: string) => GET(new NextRequest(`${URL_}?${query}`), undefined);
const post = (body: unknown) =>
  POST(new NextRequest(URL_, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), undefined);
const signIn = (id: string | null) => mockAuth.mockResolvedValue(id ? { user: { id } } : null);
const LISTS = ["notices", "reports", "takedowns", "log", "closed_notices"];
const takedown = { action: "takedown", targetType: "song", targetId: 1, reason: "spam", ground: "rules", basis: "No advertising", facts: "It sells beats.", source: "own" };

beforeEach(async () => {
  reqHeaders = new Headers({ host: "app.example", "sec-fetch-site": "same-origin" });
  testDb = memoryDb();
  await testDb.run("INSERT INTO users (id, auth_provider, is_admin) VALUES ('ada', 'email', 0), ('root', 'email', 1)");
  await testDb.run("INSERT INTO songs (name, duration, bpm, image, creator_id) VALUES ('Secret name', 60, 120, 'img', 'ada')");
  await testDb.run("INSERT INTO reports (target_type, target_id, reason, details) VALUES ('song', 1, 'spam', 'Secret details')");
});

describe("/api/admin/moderation", () => {
  it.each([
    ["signed out", null, 401],
    ["a normal user", "ada", 403],
    ["a user without a row", "ghost", 403],
  ])("%s gets nothing", async (_name, who, status) => {
    signIn(who);
    const answers = [...(await Promise.all(LISTS.map((l) => get(`list=${l}`)))), await get("list=nonsense"), await post(takedown), await post("{")];
    for (const res of answers) {
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: status === 401 ? "Unauthorized" : "Admins only" });
    }
    expect(await testDb.first("SELECT COUNT(*) AS n FROM moderation_actions")).toEqual({ n: 0 });
  });

  it("another site cannot use an admin's session", async () => {
    signIn("root");
    reqHeaders = new Headers({ host: "app.example", "sec-fetch-site": "cross-site" });
    expect((await get("list=reports")).status).toBe(403);
    expect((await post(takedown)).status).toBe(403);
    expect(await testDb.first("SELECT COUNT(*) AS n FROM takedowns")).toEqual({ n: 0 });
  });

  it("an admin reads the lists and decides", async () => {
    signIn("root");
    const res = await get("list=reports");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toMatchObject({ items: [{ target: { label: "Secret name" }, reports: [{ details: "Secret details" }] }], more: false });
    expect((await get("list=nonsense")).status).toBe(400);
    expect((await post({ ...takedown, reason: "because" })).status).toBe(400);
    // No takedown without a statement of reasons (M6.5).
    for (const missing of ["ground", "basis", "facts", "source"]) expect((await post({ ...takedown, [missing]: " " })).status).toBe(400);
    expect((await post({ action: "dismiss", targetType: "song", targetId: 1 })).status).toBe(400); // which reports?
    expect(await (await post(takedown)).json()).toEqual({ files: null });
    expect(await (await get("list=reports")).json()).toEqual({ items: [], more: false });
    expect(await (await get("list=takedowns")).json()).toMatchObject({ items: [{ target: { label: "Secret name", isDown: true } }] });
    expect((await post(takedown)).status).toBe(409);
  });
});
