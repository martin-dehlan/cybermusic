import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import type { PinataClient } from "@/features/storage/server/pinata";
import { deleteAccount } from "@/features/account/server/delete-account";
import { exportAccount } from "@/features/account/server/export-account";
import type { ModerateInput, ReportTargetType } from "../schemas";
import { listLog, listQueue, listTakedowns, LOG_PAGE, QUEUE_PAGE, REPORTS_SHOWN } from "./lists";
import { moderate } from "./moderate";
import { createReport } from "./reports";
import { loadTargets } from "./targets";

const NOW = 1_800_000_000;
const url = (cid: string) => `https://gateway.pinata.cloud/ipfs/${cid}`;

let db: Db;
let songId: number;
let trackId: number;
let commentId: number;
let deleteFile: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
let pinata: PinataClient;

/** ada made the song and commented, bob recorded the Bass track, cy reports, root is the admin. */
beforeEach(async () => {
  db = memoryDb();
  await db.run(
    `INSERT INTO users (id, name, auth_provider, is_admin) VALUES
     ('ada', 'Ada', 'email', 0), ('bob', 'Bob', 'email', 0), ('cy', 'Cy', 'email', 0), ('root', 'Root', 'email', 1)`
  );
  songId = (
    await db.run(
      "INSERT INTO songs (name, duration, bpm, image, creator_id, ipfs_url) VALUES ('Night drive', 60, 120, ?, 'ada', ?)",
      url("bafycover"),
      url("bafymix")
    )
  ).lastInsertId;
  trackId = (
    await db.run(
      `INSERT INTO tracks (song_id, instrument, creator_id, editor_id, status, ipfs_url, rights_confirmed_at, rights_version)
       VALUES (?, 'Bass', 'ada', 'bob', 'uploaded', ?, 1, 'v1')`,
      songId,
      url("bafybass")
    )
  ).lastInsertId;
  commentId = (await db.run("INSERT INTO comments (song_id, user_id, body) VALUES (?, 'ada', 'Buy my beats')", songId)).lastInsertId;
  for (const [cid, user] of [["bafycover", "ada"], ["bafymix", "ada"], ["bafybass", "bob"]]) {
    await db.run(
      `INSERT INTO uploads (id, user_id, kind, mime_type, max_bytes, size, status, file_id, cid, created_at, completed_at, attached_at, expires_at)
       VALUES (?, ?, 'audio', 'audio/webm', 99, 10, 'complete', ?, ?, 1, 1, 1, 1)`,
      `up-${cid}`,
      user,
      `file-${cid}`,
      cid
    );
  }
  deleteFile = vi.fn(async () => {});
  pinata = { mode: "mock", deleteFile } as unknown as PinataClient;
});

const idOf = (type: ReportTargetType) => ({ song: songId, track: trackId, comment: commentId })[type];
const report = (type: ReportTargetType, by = "cy") =>
  createReport(db, by, { targetType: type, targetId: idOf(type), reason: "spam", details: `about the ${type}` }, NOW);
type Files = { files?: string };
/** Decides like the page: with the files as they are now, unless the test says what the admin saw. */
const decide = async (input: ModerateInput | (Omit<Extract<ModerateInput, { action: "delete_files" }>, "files"> & Files), by = "root") => {
  const ref = { type: input.targetType, id: input.targetId };
  const { files } = (await loadTargets(db, [ref]))(ref);
  return moderate(db, pinata, by, { files, ...input } as ModerateInput, NOW + 10);
};
/** Something else happens after the target was read and before the decision is written. */
const inBetween = (sql: string, ...params: unknown[]) => {
  const batch = db.batch.bind(db);
  vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
    await db.run(sql, ...params);
    return batch(statements);
  });
};
const takedown = (type: ReportTargetType, deleteFiles = false): ModerateInput => ({
  action: "takedown",
  targetType: type,
  targetId: idOf(type),
  reason: "copyright",
  ground: "law",
  basis: "Copyright Act",
  facts: "It is someone else's.",
  source: "notice" as const,
  deleteFiles,
});
const at = (type: ReportTargetType) => ({ targetType: type, targetId: idOf(type) });
const count = async (table: string) => (await db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
const notes = (userId: string) => db.all("SELECT type, message, song_id FROM notifications WHERE user_id = ? ORDER BY id", userId);
const logged = async () => (await db.all<{ action: string }>("SELECT action FROM moderation_actions ORDER BY id")).map((r) => r.action);

describe("a user who is not an admin gets nothing", () => {
  it.each(["cy", "ada", "nobody", ""])("no rows from any list (%j)", async (who) => {
    await report("song");
    await decide(takedown("track"));
    expect((await listQueue(db, "root")).items).toHaveLength(1);
    expect(await listQueue(db, who)).toEqual({ items: [], more: false });
    expect(await listTakedowns(db, who)).toEqual({ items: [], more: false });
    expect(await listLog(db, who)).toEqual({ items: [], more: false });
  });

  it("no decision goes through, and nothing of the batch stays", async () => {
    await report("song");
    await decide(takedown("comment"));
    const inputs: Parameters<typeof decide>[0][] = [
      takedown("song", true),
      { action: "dismiss", ...at("song"), lastReportId: 99 },
      { action: "restore", ...at("comment") },
      { action: "delete_files", ...at("comment") },
    ];
    for (const input of inputs) await expect(decide(input, "cy")).rejects.toMatchObject({ status: 403 });
    expect(await logged()).toEqual(["takedown"]);
    expect(await count("visible_songs")).toBe(1);
    expect(await count("visible_comments")).toBe(0);
    expect(await db.first("SELECT action_id FROM reports")).toEqual({ action_id: null });
    expect(await db.first("SELECT ipfs_url FROM songs")).toEqual({ ipfs_url: url("bafymix") });
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it("an admin who lost the role is refused at once", async () => {
    await report("song");
    await db.run("UPDATE users SET is_admin = 0 WHERE id = 'root'");
    expect((await listQueue(db, "root")).items).toEqual([]);
    await expect(decide(takedown("song"))).rejects.toMatchObject({ status: 403 });
  });
});

describe("the database rules hold without the app's code", () => {
  const act = (action: string, admin: string | null, type = "song", id = songId) =>
    db.run("INSERT INTO moderation_actions (action, target_type, target_id, admin_id) VALUES (?, ?, ?, ?)", action, type, id, admin);

  it("only an admin adds to the log", async () => {
    await expect(act("takedown", "cy")).rejects.toThrow("moderation: admins only");
    await expect(act("takedown", null)).rejects.toThrow("moderation: admins only");
    await expect(act("dismiss", "cy")).rejects.toThrow("moderation: admins only");
    await act("takedown", "root");
    expect(await count("takedowns")).toBe(1);
  });

  it("the log cannot be changed or deleted", async () => {
    await act("takedown", "root");
    await expect(db.run("UPDATE moderation_actions SET note = 'x'")).rejects.toThrow("the log cannot be changed");
    await expect(db.run("UPDATE moderation_actions SET note = 'x', admin_id = NULL")).rejects.toThrow("the log cannot be changed");
    await expect(db.run("UPDATE moderation_actions SET admin_id = 'cy'")).rejects.toThrow("the log cannot be changed");
    await expect(db.run("DELETE FROM moderation_actions")).rejects.toThrow("the log cannot be changed");
    // Not while the admin's account exists.
    await expect(db.run("UPDATE moderation_actions SET admin_id = NULL")).rejects.toThrow("the log cannot be changed");
    // REPLACE fires no delete trigger.
    await expect(
      db.run("INSERT OR REPLACE INTO moderation_actions (id, action, target_type, target_id, admin_id) SELECT id, 'dismiss', 'song', 1, 'root' FROM moderation_actions")
    ).rejects.toThrow("the log cannot be changed");
    expect(await logged()).toEqual(["takedown"]);
  });

  it("takedowns cannot be written around the log", async () => {
    const { lastInsertId: id } = await act("takedown", "root");
    await expect(db.run("DELETE FROM takedowns")).rejects.toThrow("takedowns follow the log");
    await expect(db.run("UPDATE takedowns SET target_id = 5")).rejects.toThrow("takedowns follow the log");
    const add = (type: string, target: number) =>
      db.run("INSERT INTO takedowns (target_type, target_id, action_id) VALUES (?, ?, ?)", type, target, id);
    await expect(add("comment", commentId)).rejects.toThrow("takedowns follow the log");
    await act("restore", "root");
    expect(await count("takedowns")).toBe(0);
    // An old takedown does not count after its restore.
    await expect(add("song", songId)).rejects.toThrow("takedowns follow the log");
  });

  it("a report starts open and is closed once, by a decision about the same target", async () => {
    await report("song");
    const other = (await act("takedown", "root", "comment", commentId)).lastInsertId;
    await expect(db.run("UPDATE reports SET action_id = ?", other)).rejects.toThrow("closed by the log");
    const dismiss = (await act("dismiss", "root")).lastInsertId;
    await db.run("UPDATE reports SET action_id = ?", dismiss);
    await expect(db.run("UPDATE reports SET action_id = NULL")).rejects.toThrow("closed by the log");
    await expect(
      db.run("INSERT INTO reports (target_type, target_id, reason, action_id) VALUES ('song', 1, 'spam', ?)", dismiss)
    ).rejects.toThrow("a report starts open");
  });
});

describe("take down", () => {
  it("a song goes with its tracks and comments, its reports close and only its creator is told", async () => {
    await report("song");
    await report("song", "bob");
    expect(await decide(takedown("song"))).toEqual({ files: null });
    for (const view of ["visible_songs", "visible_tracks", "visible_comments"]) expect(await count(view)).toBe(0);
    expect((await listQueue(db, "root")).items).toEqual([]);
    // No link: the song cannot be opened any more.
    expect(await notes("ada")).toEqual([
      {
        type: "moderation_takedown",
        message: 'Your song "Night drive" was taken down. Reason: Uses music or a recording without permission.',
        song_id: null,
      },
    ]);
    expect(await notes("bob")).toEqual([]);
    expect(await notes("cy")).toEqual([]);
    // Files stay until an admin deletes them.
    expect(deleteFile).not.toHaveBeenCalled();
    expect(await db.first("SELECT ipfs_url FROM songs")).toEqual({ ipfs_url: url("bafymix") });
  });

  it("a track or a comment goes alone; the one who recorded the track is told", async () => {
    await decide(takedown("track"));
    await decide(takedown("comment"));
    expect(await count("visible_songs")).toBe(1);
    expect(await count("visible_tracks")).toBe(0);
    expect(await count("visible_comments")).toBe(0);
    expect(await notes("bob")).toMatchObject([{ message: expect.stringMatching(/^Your Bass track on "Night drive" was taken down/), song_id: songId }]);
    expect(await notes("ada")).toMatchObject([{ message: expect.stringMatching(/^Your comment on "Night drive"/), song_id: songId }]);
  });

  it("names no reason for \"something else\", and never the note", async () => {
    await decide({ ...takedown("song"), reason: "other", note: "asked legal" } as ModerateInput);
    expect(await notes("ada")).toMatchObject([{ message: 'Your song "Night drive" was taken down.' }]);
    expect((await listLog(db, "root")).items[0]).toMatchObject({ action: "takedown", reason: "other", note: "asked legal", adminName: "Root" });
  });

  it("what is down cannot be reported or taken down again", async () => {
    await decide(takedown("song"));
    for (const type of ["song", "track", "comment"] as const) await expect(report(type)).rejects.toMatchObject({ status: 404 });
    await expect(decide(takedown("song"))).rejects.toMatchObject({ status: 409 });
    expect(await logged()).toEqual(["takedown"]);
    expect(await notes("ada")).toHaveLength(1);
  });

  it("404 for something its owner deleted", async () => {
    await expect(decide({ ...takedown("song"), targetId: 777 } as ModerateInput)).rejects.toMatchObject({ status: 404 });
  });
});

describe("files", () => {
  it("a song's mix, cover and track audio are unpinned", async () => {
    expect(await decide(takedown("song", true))).toEqual({ files: { deleted: 3, keptInUse: 0, failed: 0 } });
    expect(deleteFile.mock.calls.flat().sort()).toEqual(["file-bafybass", "file-bafycover", "file-bafymix"]);
    expect(await count("uploads")).toBe(0);
    expect((await notes("ada"))[0]).toMatchObject({ message: expect.stringMatching(/Its files were removed from the song\.$/) });
    expect(await logged()).toEqual(["takedown", "delete_files"]);
  });

  it("a track keeps who recorded it and the rights confirmation; restored it is open again", async () => {
    await decide(takedown("track", true));
    const row = () => db.first("SELECT status, editor_id, ipfs_url, rights_version FROM tracks");
    expect(await row()).toEqual({ status: "uploaded", editor_id: "bob", ipfs_url: null, rights_version: "v1" });
    expect(deleteFile.mock.calls).toEqual([["file-bafybass"]]);
    await decide({ action: "restore", ...at("track") });
    expect(await row()).toEqual({ status: "open", editor_id: null, ipfs_url: null, rights_version: null });
  });

  it.each(["track", "song"] as const)("new audio on a %s is never deleted unheard", async (type) => {
    const replace = `UPDATE ${type}s SET ipfs_url = ?`;
    const before = (await loadTargets(db, [{ type, id: idOf(type) }]))({ type, id: idOf(type) }).files;
    // Between the read and the write: the whole decision is undone.
    inBetween(replace, url("bafynew"));
    await expect(decide(takedown(type, true))).rejects.toMatchObject({ status: 409 });
    // Since the admin opened the page.
    await expect(decide({ ...takedown(type, true), files: before } as ModerateInput)).rejects.toMatchObject({ status: 409 });
    expect(await logged()).toEqual([]);
    expect(await notes("ada")).toEqual([]);
    expect(await notes("bob")).toEqual([]);
    expect(await db.first(`SELECT ipfs_url FROM ${type}s`)).toEqual({ ipfs_url: url("bafynew") });
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it("a mint that starts in between keeps the files, and nobody is told otherwise", async () => {
    inBetween("UPDATE songs SET meta_url = 'ipfs://bafymeta', status = 'meta'");
    await expect(decide(takedown("song", true))).rejects.toMatchObject({ status: 409 });
    expect(await logged()).toEqual([]);
    expect(await notes("ada")).toEqual([]);
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it("a file another song uses stays", async () => {
    await db.run("INSERT INTO tracks (song_id, instrument, creator_id, ipfs_url) VALUES (?, 'Drums', 'ada', ?)", songId, url("bafybass"));
    expect(await decide(takedown("track", true))).toEqual({ files: { deleted: 0, keptInUse: 1, failed: 0 } });
    expect(deleteFile).not.toHaveBeenCalled();
  });

  it("a failed unpin shows as left and can be retried", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deleteFile.mockRejectedValueOnce(new Error("Pinata down"));
    expect(await decide(takedown("track", true))).toEqual({ files: { deleted: 0, keptInUse: 0, failed: 1 } });
    expect((await listTakedowns(db, "root")).items).toMatchObject([{ filesLeft: 1 }]);
    expect(await decide({ action: "delete_files", ...at("track") })).toEqual({ files: { deleted: 1, keptInUse: 0, failed: 0 } });
    expect((await listTakedowns(db, "root")).items).toMatchObject([{ filesLeft: 0 }]);
  });

  it("the stock cover put in place of a deleted one is not a file of the song", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    deleteFile.mockRejectedValueOnce(new Error("Pinata down"));
    expect(await decide(takedown("song", true))).toEqual({ files: { deleted: 2, keptInUse: 0, failed: 1 } });
    expect((await listTakedowns(db, "root")).items).toMatchObject([{ filesLeft: 1 }]);
    expect(await decide({ action: "delete_files", ...at("song") })).toEqual({ files: { deleted: 1, keptInUse: 0, failed: 0 } });
  });

  it("can be deleted later, but only of something that is down", async () => {
    await expect(decide({ action: "delete_files", ...at("song") })).rejects.toMatchObject({ status: 409 });
    expect(await db.first("SELECT ipfs_url FROM songs")).toEqual({ ipfs_url: url("bafymix") });
    await decide(takedown("song"));
    expect((await listTakedowns(db, "root")).items).toMatchObject([{ filesLeft: 3 }]);
    expect(await decide({ action: "delete_files", ...at("song") })).toMatchObject({ files: { deleted: 3 } });
  });

  it("a song that may be minted is hidden, its files stay (#104)", async () => {
    await db.run("UPDATE songs SET meta_url = 'ipfs://bafymeta'");
    for (const type of ["song", "track"] as const) {
      await expect(decide(takedown(type, true))).rejects.toMatchObject({ status: 409 });
      await decide(takedown(type));
    }
    expect(await count("visible_songs")).toBe(0);
    expect((await listTakedowns(db, "root")).items[0].target.filesLocked).toBe(true);
    expect(deleteFile).not.toHaveBeenCalled();
  });
});

describe("restore and dismiss", () => {
  it("restore shows it again and tells the uploader", async () => {
    await decide(takedown("song"));
    await decide({ action: "restore", ...at("song") });
    expect(await count("visible_songs")).toBe(1);
    expect((await listTakedowns(db, "root")).items).toEqual([]);
    expect((await notes("ada"))[1]).toEqual({ type: "moderation_restore", message: 'Your song "Night drive" is visible again.', song_id: songId });
    expect(await db.first("SELECT status, editor_id FROM tracks")).toEqual({ status: "uploaded", editor_id: "bob" });
    await expect(decide({ action: "restore", ...at("song") })).rejects.toMatchObject({ status: 409 });
    await decide(takedown("song"));
    expect(await count("visible_songs")).toBe(0);
  });

  it("restoring a song leaves a track that is down on its own as it is", async () => {
    await decide(takedown("track", true));
    await decide(takedown("song"));
    await decide({ action: "restore", ...at("song") });
    expect(await db.first("SELECT status, editor_id, rights_version FROM tracks")).toEqual({ status: "uploaded", editor_id: "bob", rights_version: "v1" });
    expect((await listTakedowns(db, "root")).items).toMatchObject([{ target: { type: "track", uploaderName: "Bob" } }]);
  });

  it("does not say \"visible again\" while the song is still down", async () => {
    await decide(takedown("track"));
    await decide(takedown("song"));
    await decide({ action: "restore", ...at("track") });
    expect((await notes("bob"))[1]).toMatchObject({ message: 'Your Bass track on "Night drive" is no longer taken down, but the song still is.', song_id: null });
  });

  it("dismiss closes the reports the admin saw, not a later one", async () => {
    await report("song");
    const { lastReportId } = (await listQueue(db, "root")).items[0];
    await report("song", "bob");
    await decide({ action: "dismiss", ...at("song"), lastReportId });
    expect((await listQueue(db, "root")).items).toMatchObject([{ reportCount: 1 }]);
    expect(await count("visible_songs")).toBe(1);
    expect(await count("notifications")).toBe(0);
    // Closed already, by this or another admin: no second log entry.
    await expect(decide({ action: "dismiss", ...at("song"), lastReportId })).rejects.toMatchObject({ status: 409 });
    expect(await logged()).toEqual(["dismiss"]);
  });

  it("reports of something its owner deleted can be dismissed", async () => {
    await report("comment");
    await db.run("DELETE FROM comments");
    const [item] = (await listQueue(db, "root")).items;
    expect(item.target).toMatchObject({ exists: false, id: commentId });
    await decide({ action: "dismiss", ...at("comment"), lastReportId: item.lastReportId });
    expect((await listQueue(db, "root")).items).toEqual([]);
  });
});

describe("lists", () => {
  it("the queue groups reports by target, oldest first, without who reported", async () => {
    await report("track");
    await report("song");
    await report("track", "ada");
    const { items } = await listQueue(db, "root");
    expect(items.map((i) => [i.target.type, i.reportCount])).toEqual([["track", 2], ["song", 1]]);
    expect(items[0].target).toMatchObject({ label: "Bass", songName: "Night drive", uploaderName: "Bob", audioUrl: url("bafybass"), mayBeInMix: true });
    expect(items[0].reports[0]).toEqual({ id: 3, reason: "spam", details: "about the track", createdAt: NOW, audioReplaced: false });
    // No account id leaves the server.
    expect(JSON.stringify(items)).not.toMatch(/"(ada|bob|cy)"/);
  });

  it("marks a report about audio that was replaced since", async () => {
    await report("track");
    await db.run("UPDATE tracks SET ipfs_url = ?", url("bafynew"));
    expect((await listQueue(db, "root")).items[0].reports[0].audioReplaced).toBe(true);
  });

  it("pages, and shows the newest reports of a much reported song", async () => {
    for (let i = 0; i < REPORTS_SHOWN + 2; i++) {
      await db.run("INSERT INTO users (id, auth_provider) VALUES (?, 'email')", `u${i}`);
      await report("song", `u${i}`);
    }
    const [song] = (await listQueue(db, "root")).items;
    expect(song.reportCount).toBe(REPORTS_SHOWN + 2);
    expect(song.reports.map((r) => r.id)).toEqual(Array.from({ length: REPORTS_SHOWN }, (_, i) => REPORTS_SHOWN + 2 - i));

    for (let i = 0; i < Math.max(QUEUE_PAGE, LOG_PAGE); i++) {
      await db.run("INSERT INTO reports (target_type, target_id, reason) VALUES ('comment', ?, 'spam')", 1000 + i);
      await db.run("INSERT INTO moderation_actions (action, target_type, target_id, admin_id) VALUES ('takedown', 'comment', ?, 'root')", 1000 + i);
    }
    const queue = await listQueue(db, "root");
    expect([queue.items.length, queue.more]).toEqual([QUEUE_PAGE, true]);
    await decide(takedown("song"));
    for (const list of [listLog, listTakedowns]) {
      const first = await list(db, "root");
      expect([first.items.length, first.more]).toEqual([LOG_PAGE, true]);
      const rest = await list(db, "root", first.items.at(-1)!.id);
      expect([rest.items.length, rest.more]).toEqual([1, false]);
    }
  });
});

describe("accounts", () => {
  it("an admin can delete their account; the log stays without them", async () => {
    await decide({ ...takedown("comment"), note: "ad" } as ModerateInput);
    expect((await exportAccount(db, "root"))!.moderationActions).toMatchObject([{ action: "takedown", note: "ad" }]);
    expect((await exportAccount(db, "ada"))!.moderationActions).toEqual([]);
    await deleteAccount(db, pinata, "root", NOW + 20);
    expect(await db.first("SELECT action, admin_id, note FROM moderation_actions")).toEqual({ action: "takedown", admin_id: null, note: "ad" });
    expect(await count("visible_comments")).toBe(0);
  });

  it("an uploader whose song is down can delete their account; the log names nothing of theirs", async () => {
    await db.run("DELETE FROM tracks");
    await decide(takedown("song"));
    await deleteAccount(db, pinata, "ada", NOW + 20);
    expect(await count("songs")).toBe(0);
    const [entry] = (await listLog(db, "root")).items;
    expect(entry.target).toMatchObject({ exists: false, label: "", songName: null });
  });
});
