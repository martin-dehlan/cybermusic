import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import { exportAccount } from "@/features/account/server/export-account";
import { closeNoticeSchema, createNoticeSchema, NOTICE_LIMITS, type CreateNoticeInput } from "../schemas";
import { moderate } from "./moderate";
import { closeNotice, createNotice, listNotices, NOTICES_PER_DAY, NOTICES_PER_HOUR, parseLocation } from "./notices";

const NOW = 1_800_000_000;
const HOST = "app.example";
let db: Db;

const notice = (over: Partial<CreateNoticeInput> = {}): CreateNoticeInput => ({
  category: "copyright",
  location: `https://${HOST}/song/1`,
  explanation: "This is my recording from 2024.",
  name: "Cy",
  email: "cy@example.com",
  goodFaith: true,
  ...over,
});
const send = (over: Partial<CreateNoticeInput> = {}, ip = "203.0.113.1", now = NOW) =>
  createNotice(db, { ip, secret: "s" }, HOST, notice(over), now);
const count = async () => (await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM notices"))!.n;

/** Song 1 by ada with track 1 and comment 1; song 2 is empty. root is the admin. */
beforeEach(async () => {
  db = memoryDb();
  await db.run("INSERT INTO users (id, name, auth_provider, is_admin) VALUES ('ada', 'Ada', 'email', 0), ('root', 'Root', 'email', 1)");
  await db.run(
    "INSERT INTO songs (id, name, duration, bpm, image, creator_id) VALUES (1, 'Night drive', 60, 120, 'i', 'ada'), (2, 'Loop', 60, 120, 'i', 'ada')"
  );
  await db.run("INSERT INTO tracks (id, song_id, instrument, creator_id) VALUES (1, 1, 'Bass', 'ada')");
  await db.run("INSERT INTO comments (id, song_id, user_id, body) VALUES (1, 1, 'ada', 'Buy my beats')");
});

describe("what the form may send", () => {
  const ok = (over: object) => createNoticeSchema.safeParse({ ...notice(), ...over }).success;

  it("takes a full notice, and trims it", () => {
    expect(createNoticeSchema.parse({ ...notice(), name: "  Cy  " })).toEqual(notice());
  });

  it.each([
    ["an unknown category", { category: "constructor" }],
    ["a link that is no web link", { location: "javascript:alert(1)" }],
    ["a link without a host", { location: "song 12" }],
    ["a link that is too long", { location: `https://a.example/${"x".repeat(NOTICE_LIMITS.location)}` }],
    ["a short explanation", { explanation: "illegal            " }],
    ["a long explanation", { explanation: "x".repeat(NOTICE_LIMITS.explanation + 1) }],
    ["control characters", { explanation: `This is my recording\u0000 from 2024.` }],
    ["a name with a line break", { name: "Cy\nBcc: x" }],
    ["no name", { name: " " }],
    ["no email", { email: undefined }],
    ["an invalid email", { email: "cy@example.com?bcc=x@example.com" }],
    ["text where text is not", { name: { $ne: 1 } }],
    ["no good-faith statement", { goodFaith: false }],
    ["a field it does not know", { outcome: "removed" }],
  ])("refuses %s", (_name, over) => {
    expect(ok(over)).toBe(false);
  });

  it("lets nobody give their name when it is about a child, and checks an email that is given", () => {
    expect(ok({ category: "child", name: "", email: "" })).toBe(true);
    expect(ok({ category: "child", name: undefined, email: undefined })).toBe(true);
    expect(ok({ category: "child", email: "nope" })).toBe(false);
  });
});

describe("limits", () => {
  it("per sender and hour, whatever the others send", async () => {
    for (let i = 0; i < NOTICES_PER_HOUR; i++) await send({}, "203.0.113.1", NOW + i);
    await expect(send({}, "203.0.113.1", NOW + 600)).rejects.toMatchObject({ status: 429 });
    expect(await count()).toBe(NOTICES_PER_HOUR);
    await send({}, "203.0.113.2", NOW + 600);
    await send({}, "203.0.113.1", NOW + 3600);
    expect(await count()).toBe(NOTICES_PER_HOUR + 2);
  });

  it("for everyone together per day", async () => {
    for (let i = 0; i < NOTICES_PER_DAY; i++) await send({}, `198.51.100.${i}`);
    await expect(send({}, "203.0.113.9")).rejects.toMatchObject({ status: 503 });
    expect(await count()).toBe(NOTICES_PER_DAY);
    await send({}, "203.0.113.9", NOW + 86_400);
  });

  it("keeps no IP address, and nothing about it for longer than a day", async () => {
    await send({}, "203.0.113.1");
    const rows = await db.all<{ ip_hash: string }>("SELECT * FROM notice_ip_sends");
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("203.0.113.1");
    await send({}, "203.0.113.2", NOW + 86_401);
    expect(await db.all("SELECT * FROM notice_ip_sends")).toHaveLength(1);
  });
});

describe("what the link points at", () => {
  it.each([
    [`https://${HOST}/song/1`, { songId: 1, part: null }],
    [`https://${HOST}/song/1/?track=4#x`, { songId: 1, part: { type: "track", id: 4 } }],
    [`https://${HOST}/song/1?comment=5`, { songId: 1, part: { type: "comment", id: 5 } }],
    [`https://${HOST}/song/1?track=4%20OR%201`, { songId: 1, part: null }],
    [`https://${HOST}/song/1e3`, null],
    [`https://${HOST}/song/0`, null],
    [`https://${HOST}/song/99999999999999999999`, null],
    [`https://${HOST}/profile/1`, null],
    [`https://${HOST}.evil.example/song/1`, null],
    [`https://${HOST}@evil.example/song/1`, null],
  ])("%s", (location, expected) => {
    expect(parseLocation(location, HOST)).toEqual(expected);
  });

  it.each([
    ["the song", "/song/1", "song", 1],
    ["a track", "/song/1?track=1", "track", 1],
    ["a comment", "/song/1?comment=1", "comment", 1],
    ["a track of another song", "/song/2?track=1", "song", 2],
    ["a song that does not exist", "/song/77", null, null],
  ])("finds %s and tells the sender nothing about it", async (_name, path, type, id) => {
    const answer = await send({ location: `https://${HOST}${path}` });
    expect(answer).toEqual({ reference: expect.stringMatching(/^N-[0-9A-HJKMNP-TV-Z]{10}$/) });
    expect(await db.first("SELECT target_type, target_id FROM notices")).toEqual({ target_type: type, target_id: id });
  });
});

describe("the admin's list", () => {
  it("shows nothing to anyone else", async () => {
    await send();
    expect(await listNotices(db, "ada", false)).toEqual({ items: [], more: false });
    expect((await listNotices(db, "root", false)).items).toHaveLength(1);
  });

  it("changes nothing by itself: the song stays up, and its uploader is not told", async () => {
    await send();
    expect(await db.all("SELECT id FROM visible_songs WHERE id = 1")).toHaveLength(1);
    expect(await db.all("SELECT * FROM notifications WHERE user_id = 'ada'")).toEqual([]);
  });

  it("tells the admins once until they have read it", async () => {
    const told = () => db.all("SELECT user_id, type FROM notifications");
    await send();
    await send();
    expect(await told()).toEqual([{ user_id: "root", type: "legal_notice" }]);
    await db.run("UPDATE notifications SET read = 1");
    await send();
    expect(await told()).toHaveLength(2);
  });

  it("has every open notice on some page, those about a child first", async () => {
    for (let i = 0; i < 45; i++) await send(i === 7 || i === 44 ? { category: "child" } : {}, `198.51.100.${i}`);
    const ids: number[] = [];
    for (let more = true; more; ) {
      const list = await listNotices(db, "root", false, ids.at(-1));
      ids.push(...list.items.map((n) => n.id));
      more = list.more;
    }
    expect(ids).toEqual([8, 45, ...Array.from({ length: 45 }, (_, i) => i + 1).filter((id) => id !== 8 && id !== 45)]);
  });

  it("gives the text back as it came, with the target", async () => {
    await send({ explanation: "<b>This</b> is my recording from 2024.", location: `https://${HOST}/song/1?track=1` });
    await send({ location: "https://elsewhere.example/x" });
    const { items } = await listNotices(db, "root", false);
    expect(items[0]).toMatchObject({
      explanation: "<b>This</b> is my recording from 2024.",
      name: "Cy",
      email: "cy@example.com",
      target: { type: "track", label: "Bass", isDown: false },
      closed: null,
    });
    expect(items[1]).toMatchObject({ location: "https://elsewhere.example/x", target: null });
  });
});

describe("closing", () => {
  const close = (by: string, id = 1) => closeNotice(db, by, { id, outcome: "kept", answer: "The licence allows it." }, NOW + 9);

  it("moves it to the closed ones, once", async () => {
    await send();
    await close("root");
    expect((await listNotices(db, "root", false)).items).toEqual([]);
    expect((await listNotices(db, "root", true)).items).toMatchObject([
      { closed: { at: NOW + 9, adminName: "Root", outcome: "kept", answer: "The licence allows it." } },
    ]);
    await expect(close("root")).rejects.toMatchObject({ status: 409 });
    await expect(close("root", 99)).rejects.toMatchObject({ status: 409 });
  });

  it("needs an answer, except for spam, which gets none", async () => {
    const ok = (outcome: string, answer: string) => closeNoticeSchema.safeParse({ id: 1, outcome, answer }).success;
    expect([ok("kept", " "), ok("removed", ""), ok("spam", "Why"), ok("spam", ""), ok("kept", "Why"), ok("gone", "Why")]).toEqual([false, false, false, true, true, true]);
    await send();
    await closeNotice(db, "root", { id: 1, outcome: "spam", answer: "" }, NOW + 9);
    expect((await listNotices(db, "root", true)).items).toMatchObject([{ closed: { outcome: "spam", answer: "" } }]);
  });

  it("can say that the content was gone already", async () => {
    await send();
    await closeNotice(db, "root", { id: 1, outcome: "gone", answer: "Its owner deleted it." }, NOW + 9);
    expect((await listNotices(db, "root", true)).items).toMatchObject([{ closed: { outcome: "gone" } }]);
  });

  it("tells content that was taken down and then deleted from content that was only deleted", async () => {
    await db.run("INSERT INTO songs (id, name, duration, bpm, image, creator_id) VALUES (3, 'Dub', 60, 120, 'i', 'ada')");
    await db.run("INSERT INTO comments (id, song_id, user_id, body) VALUES (2, 2, 'ada', 'Hi'), (3, 3, 'ada', 'Hi')");
    for (const at of ["2", "3", "2?comment=2", "3?comment=3"]) await send({ location: `https://${HOST}/song/${at}` });
    const why = { reason: "copyright", ground: "law", basis: "Copyright Act", facts: "A copy.", source: "notice" } as const;
    await moderate(db, null, "root", { action: "takedown", targetType: "song", targetId: 2, files: "", deleteFiles: false, ...why }, NOW + 5);
    await db.run("DELETE FROM comments WHERE id IN (2, 3)");
    await db.run("DELETE FROM songs WHERE id IN (2, 3)");
    const targets = (await listNotices(db, "root", false)).items.map((i) => i.target);
    expect(targets).toMatchObject([
      { type: "song", exists: false, isDown: true },
      { type: "song", exists: false, isDown: false },
      { type: "comment", exists: false, isDown: false, songIsDown: true }, // with its song
      { type: "comment", exists: false, isDown: false, songIsDown: false },
    ]);
  });

  it("is in the admin's own export, without the sender", async () => {
    await send();
    await close("root");
    expect((await exportAccount(db, "root"))!.closedNotices).toEqual([
      { reference: expect.any(String), outcome: "kept", answer: "The licence allows it.", closedAt: NOW + 9 },
    ]);
  });

  it("a notice cannot start closed", async () => {
    await expect(
      db.run("INSERT INTO notices (reference, category, location, explanation, created_at, closed_at) VALUES ('N', 'other', 'x', 'x', 1, 1)")
    ).rejects.toThrow("a notice starts open");
  });

  it("the database refuses anyone but an admin, and a second decision", async () => {
    await send();
    await expect(close("ada")).rejects.toMatchObject({ status: 403 });
    await expect(db.run("UPDATE notices SET outcome = 'kept'")).rejects.toThrow("moderation: admins only");
    await close("root");
    await expect(db.run("UPDATE notices SET outcome = 'removed'")).rejects.toThrow("moderation: admins only");
    await db.run("DELETE FROM notifications");
    await db.run("DELETE FROM users WHERE id = 'root'");
    expect(await db.first("SELECT closed_by, outcome FROM notices")).toEqual({ closed_by: null, outcome: "kept" });
  });
});
