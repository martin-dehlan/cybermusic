import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import type { PinataClient } from "@/features/storage/server/pinata";
import { deleteAccount } from "@/features/account/server/delete-account";
import { exportAccount } from "@/features/account/server/export-account";
import type { ModerateInput } from "../schemas";
import { moderate } from "./moderate";
import { createNotice } from "./notices";
import { createReport } from "./reports";
import { listStatements } from "./statements";

const NOW = 1_800_000_000;
const pinata = { mode: "mock", deleteFile: async () => {} } as unknown as PinataClient;
let db: Db;

/** ada made the song and commented, bob recorded the Bass track, cy reports, root is the admin. */
beforeEach(async () => {
  db = memoryDb();
  await db.run(
    `INSERT INTO users (id, name, auth_provider, is_admin) VALUES
     ('ada', 'Ada', 'email', 0), ('bob', 'Bob', 'email', 0), ('cy', 'Cy', 'email', 0), ('root', 'Root', 'email', 1)`
  );
  await db.run("INSERT INTO songs (id, name, duration, bpm, image, creator_id) VALUES (1, 'Night drive', 60, 120, 'i', 'ada')");
  await db.run("INSERT INTO tracks (id, song_id, instrument, creator_id, editor_id, status, ipfs_url) VALUES (1, 1, 'Bass', 'ada', 'bob', 'uploaded', 'https://gateway.pinata.cloud/ipfs/bafybass')");
  await db.run("INSERT INTO comments (id, song_id, user_id, body) VALUES (1, 1, 'ada', 'Buy my beats')");
});

type Type = ModerateInput["targetType"];
const takedown = (targetType: Type) =>
  moderate(
    db,
    pinata,
    "root",
    {
      action: "takedown",
      targetType,
      targetId: 1,
      reason: "copyright",
      ground: "law",
      basis: "Copyright Act, section 16",
      facts: "The recording is by someone else.",
      note: "Cy sent proof",
      deleteFiles: false,
    },
    NOW + 10
  );
const restore = (targetType: Type) => moderate(db, pinata, "root", { action: "restore", targetType, targetId: 1 }, NOW + 20);
const report = (by: string, targetType: Type) => createReport(db, by, { targetType, targetId: 1, reason: "spam" }, NOW);
const notice = (path: string) =>
  createNotice(
    db,
    { ip: "203.0.113.1", secret: "s" },
    "app.example",
    { category: "copyright", location: `https://app.example${path}`, explanation: "This is my recording.", name: "Dee", email: "dee@example.com", goodFaith: true },
    NOW
  );
const of = async (user: string) => (await listStatements(db, user)).items;

describe("the statement of reasons", () => {
  it("goes to the uploader alone and names neither the reporter nor the note", async () => {
    await report("cy", "track");
    await takedown("track");
    const items = await of("bob");
    expect(items).toEqual([
      {
        id: 1,
        what: 'Your Bass track on "Night drive"',
        quote: null,
        reason: "copyright",
        ground: "law",
        basis: "Copyright Act, section 16",
        facts: "The recording is by someone else.",
        source: "notice",
        inForce: true,
        filesDeleted: false,
        createdAt: NOW + 10,
      },
    ]);
    for (const user of ["ada", "cy", "root"]) expect(await of(user)).toEqual([]);
  });

  it("quotes a comment, because it is gone from the page", async () => {
    await takedown("comment");
    expect(await of("ada")).toMatchObject([{ what: 'Your comment on "Night drive"', quote: "Buy my beats" }]);
  });

  it("says when a takedown was lifted, and starts anew with the next one", async () => {
    await takedown("song");
    await restore("song");
    expect(await of("ada")).toMatchObject([{ id: 1, inForce: false }]);
    await takedown("song");
    expect(await of("ada")).toMatchObject([{ id: 3, inForce: true }, { id: 1, inForce: false }]);
  });

  it("says when files were deleted, for the takedown they were deleted in", async () => {
    await takedown("track");
    await restore("track");
    await takedown("track");
    await db.run("INSERT INTO moderation_actions (admin_id, action, target_type, target_id, created_at) VALUES ('root', 'delete_files', 'track', 1, 1)");
    expect(await of("bob")).toMatchObject([{ filesDeleted: true }, { filesDeleted: false }]);
  });

  it.each([
    ["nobody reported it", async () => {}, "own"],
    ["only the admin reported it", () => report("root", "track"), "own"],
    ["only another part was reported", () => report("cy", "comment"), "own"],
    ["a user reported it", () => report("cy", "track"), "notice"],
    ["a legal notice named it", () => notice("/song/1?track=1"), "notice"],
    ["a legal notice named its song", () => notice("/song/1"), "notice"],
    ["a legal notice named another part", () => notice("/song/1?comment=1"), "own"],
  ] as const)("source when %s", async (_name, before, source) => {
    await before();
    await takedown("track");
    expect(await of("bob")).toMatchObject([{ source }]);
  });

  it("is not written when the takedown fails", async () => {
    await takedown("song");
    await expect(takedown("song")).rejects.toMatchObject({ status: 409 });
    expect(await of("ada")).toHaveLength(1);
  });

  it("is in the account export, and goes with the account", async () => {
    await takedown("track");
    expect((await exportAccount(db, "bob"))!.statements).toMatchObject([{ decision: 1, basis: "Copyright Act, section 16", source: "own" }]);
    await deleteAccount(db, pinata, "bob", NOW + 20);
    expect(await db.all("SELECT * FROM statements")).toEqual([]);
  });
});
