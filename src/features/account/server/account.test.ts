import { describe, it, expect, beforeEach } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import type { PinataClient } from "@/features/storage/server/pinata";
import { mockFileByCid, mockPinata, mockReceive, resetMockStore, verifyMockToken } from "@/features/storage/server/pinata-mock";
import { completeUpload, createUpload } from "@/features/storage/server/uploads";
import { markAttached } from "@/features/storage/server/unpin";
import { DELETED_USER_ID, deleteAccount } from "./delete-account";
import { getPublicProfile } from "@/features/profile/server/profile";
import { exportAccount } from "./export-account";

const NOW = 1_800_000_000;

let db: Db;
let pinata: PinataClient;

beforeEach(async () => {
  resetMockStore();
  db = memoryDb();
  pinata = mockPinata("http://localhost:3000");
  await db.run(
    "INSERT INTO users (id, name, email, auth_provider) VALUES ('ada', 'Ada', 'ada@example.com', 'github'), ('bob', 'Bob', NULL, 'siwe')"
  );
  await db.run("INSERT INTO user_identities (provider, provider_account_id, user_id) VALUES ('github', '42', 'ada')");
  await db.run("INSERT INTO auth_sessions (id, user_id, expires_at, method) VALUES ('sid-1', 'ada', ?, 'github')", NOW + 3600);
});

async function upload(user: string, fill: number) {
  const t = await createUpload(db, pinata, user, { kind: "audio", mimeType: "audio/webm", size: 100 }, NOW);
  const claims = await verifyMockToken(new URL(t.url).searchParams.get("t")!, NOW);
  const f = await mockReceive(claims!, new Blob([new Uint8Array(100).fill(fill)], { type: "audio/webm" }));
  const done = await completeUpload(db, pinata, user, t.uploadId, f.id, NOW);
  await markAttached(db, user, done.url, NOW);
  return done;
}
const song = async (creator: string, status = "open") =>
  (
    await db.run(
      "INSERT INTO songs (name, duration, bpm, image, creator_id, status) VALUES ('s', 60, 120, 'img', ?, ?)",
      creator,
      status
    )
  ).lastInsertId;
const track = async (songId: number, creator: string, editor: string | null, status: string, url: string | null = null) =>
  (
    await db.run(
      "INSERT INTO tracks (song_id, instrument, creator_id, editor_id, status, ipfs_url) VALUES (?, 'Bass', ?, ?, ?, ?)",
      songId,
      creator,
      editor,
      status,
      url
    )
  ).lastInsertId;
const count = async (sql: string, ...p: unknown[]) => (await db.first<{ n: number }>(sql, ...p))!.n;

describe("deleteAccount", () => {
  it("deletes a solo song with its files, keeps a shared one under the placeholder", async () => {
    // Each file goes on its track at once: the next upload's sweep would collect an unused one.
    const soloFile = await upload("ada", 1);
    const solo = await song("ada");
    await track(solo, "ada", "ada", "uploaded", soloFile.url);
    const sharedFile = await upload("ada", 2);
    const shared = await song("ada");
    await track(shared, "ada", "ada", "uploaded", sharedFile.url);
    await track(shared, "ada", "bob", "editing");
    await db.run("INSERT INTO comments (song_id, user_id, body) VALUES (?, 'ada', 'mine'), (?, 'bob', 'his')", shared, shared);

    const report = await deleteAccount(db, pinata, "ada", NOW);

    expect(report).toMatchObject({ songsDeleted: 1, songsKept: 1 });
    expect(report!.unpin.unpinned).toEqual([soloFile.cid]);
    expect(mockFileByCid(soloFile.cid)).toBeNull();
    expect(mockFileByCid(sharedFile.cid)).not.toBeNull();
    expect(await count("SELECT COUNT(*) AS n FROM songs WHERE id = ?", solo)).toBe(0);
    expect((await db.first<{ creator_id: string }>("SELECT creator_id FROM songs WHERE id = ?", shared))!.creator_id).toBe(DELETED_USER_ID);
    expect(await count("SELECT COUNT(*) AS n FROM tracks WHERE creator_id = 'ada' OR editor_id = 'ada'")).toBe(0);
    // Bob's claim and comment stay.
    expect(await count("SELECT COUNT(*) AS n FROM tracks WHERE editor_id = 'bob'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM comments")).toBe(1);
    // The shared song's file stays counted, under the placeholder.
    expect(await count("SELECT COUNT(*) AS n FROM uploads WHERE cid = ? AND user_id = ?", sharedFile.cid, DELETED_USER_ID)).toBe(1);
  });

  it("removes the user, identities, sessions and notifications, and keeps no personal data on the placeholder", async () => {
    await db.run("INSERT INTO notifications (user_id, type, message) VALUES ('ada', 'x', 'y')");
    await deleteAccount(db, pinata, "ada", NOW);
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE id = 'ada'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM user_identities")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM auth_sessions")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM notifications")).toBe(0);
    expect(await db.first("SELECT name, email, address, bio, avatar, is_admin FROM users WHERE id = ?", DELETED_USER_ID)).toEqual({
      name: null,
      email: null,
      address: null,
      bio: null,
      avatar: null,
      is_admin: 0,
    });
  });

  it("removes a pending email sign-in code of the user's email login, and only that one", async () => {
    await db.run("INSERT INTO user_identities (provider, provider_account_id, user_id) VALUES ('email', 'ada@example.com', 'ada')");
    const code = "INSERT INTO email_login_codes (email, code_hash, expires_at, last_sent_at, window_start) VALUES (?, 'h', ?, ?, ?)";
    await db.run(code, "ada@example.com", NOW + 600, NOW, NOW);
    await db.run(code, "bob@example.com", NOW + 600, NOW, NOW);
    await deleteAccount(db, pinata, "ada", NOW);
    const left = await db.all<{ email: string }>("SELECT email FROM email_login_codes");
    expect(left.map((r) => r.email)).toEqual(["bob@example.com"]);
  });

  it("keeps the reports the user sent, without their id and words", async () => {
    const insert = "INSERT INTO reports (target_type, target_id, reporter_id, reason, details) VALUES ('song', ?, ?, 'other', 'my words')";
    await db.run(insert, 1, "ada");
    await db.run(insert, 2, "ada");
    await db.run(insert, 1, "bob");
    await deleteAccount(db, pinata, "ada", NOW);
    expect(await db.all("SELECT target_id, reporter_id, reason, details FROM reports ORDER BY id")).toEqual([
      { target_id: 1, reporter_id: null, reason: "other", details: null },
      { target_id: 2, reporter_id: null, reason: "other", details: null },
      { target_id: 1, reporter_id: "bob", reason: "other", details: "my words" },
    ]);
  });

  it("opens a track the user claimed on someone else's song but never uploaded", async () => {
    const s = await song("bob");
    const claimed = await track(s, "bob", "ada", "editing");
    const recorded = await track(s, "bob", "ada", "uploaded", "ipfs://bafyrecorded");
    await deleteAccount(db, pinata, "ada", NOW);
    expect(await db.first("SELECT editor_id, status FROM tracks WHERE id = ?", claimed)).toEqual({ editor_id: null, status: "open" });
    expect(await db.first("SELECT editor_id, status FROM tracks WHERE id = ?", recorded)).toEqual({
      editor_id: DELETED_USER_ID,
      status: "uploaded",
    });
  });

  it("keeps a minted song even when nobody else worked on it", async () => {
    const s = await song("ada", "minted");
    expect(await deleteAccount(db, pinata, "ada", NOW)).toMatchObject({ songsDeleted: 0, songsKept: 1 });
    expect((await db.first<{ creator_id: string }>("SELECT creator_id FROM songs WHERE id = ?", s))!.creator_id).toBe(DELETED_USER_ID);
  });

  it("keeps a song that may be minted (status 'meta', a metadata URL) and its metadata file", async () => {
    const t = await createUpload(db, pinata, "ada", { kind: "metadata", mimeType: "application/json", size: 50 }, NOW);
    const claims = await verifyMockToken(new URL(t.url).searchParams.get("t")!, NOW);
    const f = await mockReceive(claims!, new Blob([new Uint8Array(50).fill(7)], { type: "application/json" }));
    const meta = await completeUpload(db, pinata, "ada", t.uploadId, f.id, NOW);
    const s = await song("ada", "meta");
    await db.run("UPDATE songs SET meta_url = ? WHERE id = ?", meta.url, s);
    // An orphan metadata file (an earlier mint attempt) may be the only copy a token points at.
    const t2 = await createUpload(db, pinata, "ada", { kind: "metadata", mimeType: "application/json", size: 50 }, NOW);
    const c2 = await verifyMockToken(new URL(t2.url).searchParams.get("t")!, NOW);
    const f2 = await mockReceive(c2!, new Blob([new Uint8Array(50).fill(8)], { type: "application/json" }));
    const orphan = await completeUpload(db, pinata, "ada", t2.uploadId, f2.id, NOW);

    expect(await deleteAccount(db, pinata, "ada", NOW)).toMatchObject({ songsDeleted: 0, songsKept: 1 });
    expect((await db.first<{ creator_id: string }>("SELECT creator_id FROM songs WHERE id = ?", s))!.creator_id).toBe(DELETED_USER_ID);
    expect(mockFileByCid(meta.cid)).not.toBeNull();
    expect(mockFileByCid(orphan.cid)).not.toBeNull();
  });

  it("a request that fails before the last step can be retried by the same session", async () => {
    const s = await song("ada");
    let fail = true;
    const flaky: Db = {
      ...db,
      batch: async (stmts) => {
        if (fail && stmts.some((x) => x.sql.startsWith("DELETE FROM users"))) {
          fail = false;
          throw new Error("D1 hiccup");
        }
        return db.batch(stmts);
      },
    };
    await expect(deleteAccount(flaky, pinata, "ada", NOW)).rejects.toThrow("D1 hiccup");
    expect(await count("SELECT COUNT(*) AS n FROM songs WHERE id = ?", s)).toBe(0); // step 1 done
    expect(await count("SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = 'ada'")).toBe(1); // still signed in
    expect(await deleteAccount(flaky, pinata, "ada", NOW)).toMatchObject({ songsDeleted: 0 });
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE id = 'ada'")).toBe(0);
  });

  it("still deletes when Pinata is not configured, keeping the file rows for a later unpin", async () => {
    const f = await upload("ada", 3);
    const report = await deleteAccount(db, null, "ada", NOW);
    expect(report!.unpin.failed).toEqual([f.cid]);
    expect(await count("SELECT COUNT(*) AS n FROM users WHERE id = 'ada'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM uploads WHERE user_id = ?", DELETED_USER_ID)).toBe(1);
    // The next upload by anyone retries the placeholder's failed unpins.
    await createUpload(db, pinata, "bob", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    expect(await count("SELECT COUNT(*) AS n FROM uploads WHERE user_id = ?", DELETED_USER_ID)).toBe(0);
    expect(mockFileByCid(f.cid)).toBeNull();
  });

  it("works for a second user too (placeholder already there), and never for the placeholder or a missing user", async () => {
    await song("ada", "minted");
    await song("bob", "minted");
    await deleteAccount(db, pinata, "ada", NOW);
    expect(await deleteAccount(db, pinata, "bob", NOW)).toMatchObject({ songsKept: 1 });
    expect(await count("SELECT COUNT(*) AS n FROM songs WHERE creator_id = ?", DELETED_USER_ID)).toBe(2);
    expect(await deleteAccount(db, pinata, DELETED_USER_ID, NOW)).toBeNull();
    expect(await deleteAccount(db, pinata, "nobody", NOW)).toBeNull();
    expect(await getPublicProfile(db, DELETED_USER_ID)).toBeNull();
  });
});

describe("exportAccount", () => {
  it("exports the user's own rows and no session ids", async () => {
    const s = await song("ada");
    const taken = await track(s, "ada", "bob", "uploaded", "ipfs://bafybob");
    await db.run("UPDATE tracks SET rights_confirmed_at = ?, rights_version = 'v1' WHERE id = ?", NOW, taken);
    const other = await song("bob");
    await track(other, "bob", "ada", "editing");
    await db.run("INSERT INTO comments (song_id, user_id, body) VALUES (?, 'ada', 'nice')", other);
    await upload("ada", 9);
    await db.run(
      "INSERT INTO reports (target_type, target_id, reporter_id, reason, details) VALUES ('song', ?, 'ada', 'spam', 'ad'), ('song', ?, 'bob', 'spam', NULL)",
      other,
      s
    );

    const data = await exportAccount(db, "ada");

    expect(data!.user).toMatchObject({ id: "ada", name: "Ada", email: "ada@example.com", authProvider: "github" });
    expect(data!.identities).toEqual([expect.objectContaining({ provider: "github", providerAccountId: "42" })]);
    expect(data!.sessions).toEqual([expect.objectContaining({ method: "github" })]);
    expect(JSON.stringify(data)).not.toContain("sid-1");
    expect(data!.songs.map((x) => x.id)).toEqual([s]);
    expect(data!.tracks).toEqual([
      expect.objectContaining({ songId: s, createdByYou: true, recordedByYou: false, rightsConfirmedAt: NOW, rightsVersion: "v1" }),
      expect.objectContaining({ songId: other, createdByYou: false, recordedByYou: true }),
    ]);
    expect(data!.comments).toEqual([expect.objectContaining({ body: "nice" })]);
    expect(data!.uploads).toHaveLength(1);
    expect(data!.reports).toEqual([expect.objectContaining({ targetType: "song", targetId: other, reason: "spam", details: "ad" })]);
  });

  it("returns null for a missing user", async () => {
    expect(await exportAccount(db, "nobody")).toBeNull();
  });
});
