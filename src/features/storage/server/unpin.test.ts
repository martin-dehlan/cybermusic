import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import { livePinata, type PinataClient } from "./pinata";
import { mockFileByCid, mockPinata, mockReceive, mockStore, resetMockStore, verifyMockToken } from "./pinata-mock";
import { userUsage } from "./quota";
import { completeUpload, createUpload } from "./uploads";
import { cidsOf, markAttached, releaseCids, releaseUserUploads, SETTLE_SECONDS, sweepUserUploads } from "./unpin";

const NOW = 1_800_000_000;
const LATER = NOW + SETTLE_SECONDS + 1;

describe("delete = unpin", () => {
  let db: Db;
  let pinata: PinataClient;
  let songId: number;

  beforeEach(async () => {
    resetMockStore();
    db = memoryDb();
    pinata = mockPinata("http://localhost:3000");
    for (const u of ["alice", "bob"]) await db.run("INSERT INTO users (id, auth_provider) VALUES (?, 'github')", u);
    songId = (
      await db.run("INSERT INTO songs (name, duration, bpm, image, creator_id) VALUES ('s', 60, 120, 'img', 'alice')")
    ).lastInsertId;
  });

  async function upload(user: string, fill: number, size = 100) {
    const t = await createUpload(db, pinata, user, { kind: "audio", mimeType: "audio/webm", size }, NOW);
    const claims = await verifyMockToken(new URL(t.url).searchParams.get("t")!, NOW);
    const f = await mockReceive(claims!, new Blob([new Uint8Array(size).fill(fill)], { type: "audio/webm" }));
    return completeUpload(db, pinata, user, t.uploadId, f.id, NOW);
  }
  const addTrack = (url: string | null) =>
    db.run("INSERT INTO tracks (song_id, instrument, creator_id, ipfs_url) VALUES (?, 'Bass', 'alice', ?)", songId, url);

  it("unpins a file nothing uses any more, drops its row and frees the quota", async () => {
    const { url, cid } = await upload("alice", 1);
    expect((await userUsage(db, "alice", NOW)).usedBytes).toBe(100);

    const report = await releaseCids(db, pinata, cidsOf([url]), LATER);
    expect(report).toEqual({ unpinned: [cid], kept: [], failed: [] });
    expect(mockFileByCid(cid)).toBeNull();
    expect(mockStore().totalBytes).toBe(0);
    expect((await userUsage(db, "alice", NOW)).usedBytes).toBe(0);
  });

  it("keeps a file another track, a fork's cover or a song mix still uses", async () => {
    const a = await upload("alice", 1);
    const b = await upload("alice", 2);
    const c = await upload("alice", 3);
    await addTrack(a.url);
    await db.run("UPDATE songs SET image = ?, ipfs_url = ? WHERE id = ?", b.url, `ipfs://${c.cid}`, songId);

    const report = await releaseCids(db, pinata, [a.cid, b.cid, c.cid], LATER);
    expect(report.kept.sort()).toEqual([a.cid, b.cid, c.cid].sort());
    expect(mockFileByCid(a.cid)).not.toBeNull();
  });

  it("ignores files we did not upload (seed covers, legacy pins)", async () => {
    expect(await releaseCids(db, pinata, ["QmLegacy"], LATER)).toEqual({ unpinned: [], kept: [], failed: [] });
  });

  it("keeps the row (and the quota) when Pinata fails or is not configured", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { cid } = await upload("alice", 1);
    const broken: PinataClient = { ...pinata, deleteFile: async () => Promise.reject(new Error("502")) };
    expect((await releaseCids(db, broken, [cid], LATER)).failed).toEqual([cid]);
    expect((await releaseCids(db, null, [cid], LATER)).failed).toEqual([cid]);
    expect((await userUsage(db, "alice", NOW)).usedBytes).toBe(100);
    // A later retry works.
    expect((await releaseCids(db, pinata, [cid], LATER)).unpinned).toEqual([cid]);
  });

  it("drops the bytes only when the last record of a CID goes (mock)", async () => {
    const first = await upload("alice", 9);
    const second = await upload("bob", 9); // same bytes, same CID, second Pinata file
    expect(second.cid).toBe(first.cid);
    await addTrack(first.url);
    // Track still refers to the CID: nothing is unpinned, for either user.
    expect((await releaseCids(db, pinata, [first.cid], LATER)).kept).toEqual([first.cid]);
    await db.run("DELETE FROM tracks");
    expect((await releaseCids(db, pinata, [first.cid], LATER)).unpinned).toEqual([first.cid]);
    expect(mockStore().files.size).toBe(0);
    expect(mockStore().totalBytes).toBe(0);
  });

  it("account deletion releases what only that user's content used", async () => {
    const mine = await upload("bob", 4);
    const used = await upload("bob", 5);
    await addTrack(used.url); // bob's take on alice's song stays (CC BY contribution)
    const report = await releaseUserUploads(db, pinata, "bob", NOW);
    expect(report.unpinned).toEqual([mine.cid]);
    expect(report.kept).toEqual([used.cid]);
  });

  it("releases an attached upload at once, but never a fresh unattached one", async () => {
    const attached = await upload("alice", 6);
    await markAttached(db, "alice", attached.url, NOW);
    expect((await releaseCids(db, pinata, [attached.cid], NOW)).unpinned).toEqual([attached.cid]);

    // Same bytes as a file being released, uploaded by bob a moment ago, not attached yet.
    const a = await upload("alice", 7);
    await markAttached(db, "alice", a.url, NOW);
    const b = await upload("bob", 7);
    await releaseCids(db, pinata, [a.cid], NOW);
    expect(await db.first("SELECT user_id FROM uploads WHERE cid = ?", b.cid)).toEqual({ user_id: "bob" });
    expect(mockFileByCid(b.cid)).not.toBeNull();
  });

  it("the sweep retries failed unpins and collects never-attached uploads once settled", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const orphan = await upload("alice", 1);
    const failed = await upload("alice", 2);
    const used = await upload("alice", 3);
    // (attach after all uploads: signing an upload runs the sweep itself)
    await markAttached(db, "alice", failed.url, NOW);
    await addTrack(used.url);
    const broken: PinataClient = { ...pinata, deleteFile: async () => Promise.reject(new Error("502")) };
    expect((await releaseCids(db, broken, [failed.cid], NOW)).failed).toEqual([failed.cid]);

    // Right away: only the attached-then-failed one is due; the fresh orphan is settling.
    expect((await sweepUserUploads(db, pinata, "alice", NOW)).unpinned).toEqual([failed.cid]);
    // Later: the orphan goes, the used take stays.
    expect((await sweepUserUploads(db, pinata, "alice", LATER)).unpinned).toEqual([orphan.cid]);
    expect(await db.all("SELECT cid FROM uploads WHERE user_id = 'alice'")).toEqual([{ cid: used.cid }]);
  });

  it("the sweep never collects NFT metadata (it may live only in a tokenURI)", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "metadata", mimeType: "application/json", size: 2 }, NOW);
    const claims = await verifyMockToken(new URL(t.url).searchParams.get("t")!, NOW);
    const f = await mockReceive(claims!, new Blob(["{}"], { type: "application/json" }));
    const meta = await completeUpload(db, pinata, "alice", t.uploadId, f.id, NOW);
    expect((await sweepUserUploads(db, pinata, "alice", LATER)).unpinned).toEqual([]);
    expect(mockFileByCid(meta.cid)).not.toBeNull();
  });

  it("signing a new upload sweeps the user's unused uploads first (frees quota)", async () => {
    await upload("alice", 1, 1000);
    expect((await userUsage(db, "alice", LATER)).usedBytes).toBe(1000);
    await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, LATER);
    expect((await userUsage(db, "alice", LATER)).usedBytes).toBe(0);
  });

  it("cidsOf takes gateway URLs and ipfs URIs, skips the rest", () => {
    expect(cidsOf(["https://g/ipfs/bafy1", "ipfs://bafy1", "ipfs://bafy2/x.json", null, "https://example.com/a"])).toEqual([
      "bafy1",
      "bafy2",
    ]);
  });

  it("live client: DELETE by id, 404 counts as done, other errors throw", async () => {
    const calls: string[] = [];
    const statuses = [200, 404, 500];
    const fetchStub = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method} ${String(url)}`);
      return new Response(null, { status: statuses.shift() });
    }) as unknown as typeof fetch;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const client = livePinata("jwt", undefined, fetchStub);
    await client.deleteFile("f1");
    await client.deleteFile("f2");
    await expect(client.deleteFile("f3")).rejects.toMatchObject({ status: 502 });
    expect(calls[0]).toBe("DELETE https://api.pinata.cloud/v3/files/public/f1");
  });
});
