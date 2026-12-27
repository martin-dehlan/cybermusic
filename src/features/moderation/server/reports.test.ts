import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import { createReport, REPORTS_PER_HOUR } from "./reports";

const NOW = 1_800_000_000;
let db: Db;
let songId: number;

const newSong = async () =>
  (await db.run("INSERT INTO songs (name, duration, bpm, image, creator_id) VALUES ('s', 60, 120, 'img', 'ada')")).lastInsertId;
const rows = () => db.all("SELECT target_type, target_id, reporter_id, reason, details, created_at FROM reports ORDER BY id");

beforeEach(async () => {
  db = memoryDb();
  await db.run("INSERT INTO users (id, auth_provider) VALUES ('ada', 'github'), ('bob', 'siwe'), ('cy', 'email')");
  songId = await newSong();
});

describe("createReport", () => {
  it("stores reports of a song, a track and a comment", async () => {
    const track = (await db.run("INSERT INTO tracks (song_id, instrument, creator_id) VALUES (?, 'Bass', 'ada')", songId)).lastInsertId;
    const comment = (await db.run("INSERT INTO comments (song_id, user_id, body) VALUES (?, 'ada', 'hi')", songId)).lastInsertId;
    await createReport(db, "bob", { targetType: "song", targetId: songId, reason: "other", details: "why" }, NOW);
    await createReport(db, "bob", { targetType: "track", targetId: track, reason: "copyright" }, NOW);
    await createReport(db, "bob", { targetType: "comment", targetId: comment, reason: "abuse", details: "" }, NOW);
    const common = { reporter_id: "bob", created_at: NOW };
    expect(await rows()).toEqual([
      { ...common, target_type: "song", target_id: songId, reason: "other", details: "why" },
      { ...common, target_type: "track", target_id: track, reason: "copyright", details: null },
      { ...common, target_type: "comment", target_id: comment, reason: "abuse", details: null },
    ]);
  });

  it("refuses a target that does not exist", async () => {
    // The id exists as a song, not as a comment.
    await expect(createReport(db, "bob", { targetType: "comment", targetId: songId, reason: "spam" }, NOW)).rejects.toMatchObject({
      status: 404,
    });
    expect(await rows()).toEqual([]);
  });

  it("keeps the first report when the same user reports again; another user's counts", async () => {
    const report = { targetType: "song", targetId: songId, reason: "spam" } as const;
    expect(await createReport(db, "bob", report, NOW)).toBe("created");
    expect(await createReport(db, "bob", { ...report, reason: "abuse" }, NOW + 5)).toBe("already-reported");
    expect(await createReport(db, "cy", report, NOW)).toBe("created");
    expect(await rows()).toMatchObject([
      { reporter_id: "bob", reason: "spam" },
      { reporter_id: "cy", reason: "spam" },
    ]);
  });

  it("stores a track's audio, and takes a new report once it was replaced", async () => {
    const track = (
      await db.run("INSERT INTO tracks (song_id, instrument, creator_id, ipfs_url) VALUES (?, 'Bass', 'ada', 'ipfs://one')", songId)
    ).lastInsertId;
    const report = { targetType: "track", targetId: track, reason: "copyright" } as const;
    expect(await createReport(db, "bob", report, NOW)).toBe("created");
    expect(await createReport(db, "bob", report, NOW)).toBe("already-reported");
    await db.run("UPDATE tracks SET ipfs_url = 'ipfs://two' WHERE id = ?", track);
    expect(await createReport(db, "bob", report, NOW)).toBe("created");
    expect(await db.all("SELECT audio_url FROM reports ORDER BY id")).toEqual([{ audio_url: "ipfs://one" }, { audio_url: "ipfs://two" }]);
  });

  it("limits new reports per user and hour", async () => {
    const report = (targetId: number) => ({ targetType: "song", targetId, reason: "spam" }) as const;
    for (let i = 0; i < REPORTS_PER_HOUR; i++) await createReport(db, "bob", report(await newSong()), NOW + i);
    const next = await newSong();
    await expect(createReport(db, "bob", report(next), NOW + 60)).rejects.toMatchObject({
      status: 429,
      details: { retryAfter: 3540 },
    });
    // At the limit a repeat is still a repeat, and others are not affected.
    expect(await createReport(db, "bob", report(next - 1), NOW + 60)).toBe("already-reported");
    expect(await createReport(db, "cy", report(next), NOW + 60)).toBe("created");
    // The oldest one leaves the window.
    expect(await createReport(db, "bob", report(next), NOW + 3600)).toBe("created");
    await expect(createReport(db, "bob", report(songId), NOW + 3600)).rejects.toMatchObject({ status: 429 });
  });

  it("holds the limit for requests at the same time", async () => {
    const ids = await Promise.all(Array.from({ length: REPORTS_PER_HOUR + 5 }, newSong));
    await Promise.allSettled(ids.map((targetId) => createReport(db, "bob", { targetType: "song", targetId, reason: "spam" }, NOW)));
    expect(await rows()).toHaveLength(REPORTS_PER_HOUR);
  });
});
