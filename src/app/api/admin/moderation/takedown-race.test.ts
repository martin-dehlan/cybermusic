import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { LICENCE_VERSION } from "@/lib/licence";
import { memoryDb } from "@/lib/testing/memory-db";

vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: "ada" } }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.example", "sec-fetch-site": "same-origin" }) }));
let testDb = memoryDb();
vi.mock("@/lib/db", async (original) => ({ ...(await original<typeof import("@/lib/db")>()), getDb: async () => testDb }));

import { PATCH } from "../../songs/[id]/route";
import { PUT } from "../../tracks/[id]/upload/route";

const url = (cid: string) => `https://gateway.pinata.cloud/ipfs/${cid}`;
const ctx = { params: Promise.resolve({ id: "1" }) };
const request = (method: string, body: unknown) =>
  new NextRequest("http://app.example/api/x", { method, body: JSON.stringify(body) });

/** The song is taken down after the route's own check, when it looks up the upload. */
function takeDownDuringRequest() {
  const first = testDb.first.bind(testDb);
  vi.spyOn(testDb, "first").mockImplementation((async (sql: string, ...params: unknown[]) => {
    if (sql.includes("FROM uploads") && !(await first("SELECT 1 FROM takedowns")))
      await testDb.run("INSERT INTO moderation_actions (action, target_type, target_id, admin_id, reason) VALUES ('takedown', 'song', 1, 'root', 'spam')");
    return first(sql, ...params);
  }) as typeof testDb.first);
}

beforeEach(async () => {
  testDb = memoryDb();
  await testDb.run("INSERT INTO users (id, auth_provider, is_admin) VALUES ('ada', 'email', 0), ('root', 'email', 1)");
  await testDb.run("INSERT INTO songs (name, duration, bpm, image, creator_id) VALUES ('S', 60, 120, 'img', 'ada')");
  await testDb.run("INSERT INTO tracks (song_id, instrument, creator_id) VALUES (1, 'Bass', 'ada')");
  for (const [cid, kind] of [["bafymeta", "metadata"], ["bafytake", "audio"]])
    await testDb.run(
      `INSERT INTO uploads (id, user_id, kind, mime_type, max_bytes, size, status, file_id, cid, created_at, completed_at, expires_at)
       VALUES (?, 'ada', ?, 'x/y', 9, 9, 'complete', ?, ?, 1, 1, 1)`,
      cid, kind, `file-${cid}`, cid
    );
});

const mint = () => PATCH(request("PATCH", { status: "meta", meta_url: url("bafymeta") }), ctx);
const upload = () => PUT(request("PUT", { ipfsUrl: url("bafytake"), rightsVersion: LICENCE_VERSION }), ctx);

it("a takedown during a mint step stops it: no metadata for deleted files", async () => {
  takeDownDuringRequest();
  expect((await mint()).status).toBe(404);
  expect(await testDb.first("SELECT meta_url FROM songs")).toEqual({ meta_url: null });
});

it("a takedown during an upload stops it: no new audio on a hidden track", async () => {
  takeDownDuringRequest();
  expect((await upload()).status).toBe(404);
  expect(await testDb.first("SELECT ipfs_url, status FROM tracks")).toEqual({ ipfs_url: null, status: "open" });
});

it("without a takedown both go through", async () => {
  expect((await upload()).status).toBe(200);
  expect((await mint()).status).toBe(200);
});
