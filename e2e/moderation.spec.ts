import { test, expect, type APIRequestContext, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { sessionCookie, sessionHeaders, setAdmin } from "./auth";
import { uploadAudio } from "./upload-helpers";
import { LICENCE_VERSION } from "../src/lib/licence";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6).
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.143" } });

// Cold `next dev` compiles many routes here, and other specs run at the same time.
test.describe.configure({ timeout: 120_000 });

const json = { "content-type": "application/json" };
const API = "/api/admin/moderation";
/** The statement of reasons every takedown needs (M6.5). */
const WHY = { ground: "law", basis: "Copyright Act", facts: "It is someone else's recording.", source: "notice" };

/** A song by a new user with a Bass recording, an open Drums track and a comment; each reported once. */
async function reportedSong(request: APIRequestContext) {
  const ownerId = randomUUID();
  const owner = await sessionHeaders(ownerId, json);
  const name = `Night drive ${ownerId.slice(0, 8)}`;
  const post = async (headers: Record<string, string>, url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: number }).id;
  };
  const songId = await post(owner, "/api/songs", { name, duration: 30, bpm: 120 });
  const trackId = await post(owner, "/api/tracks", { songId, instrument: "Bass" });
  const drumsId = await post(owner, "/api/tracks", { songId, instrument: "Drums" });
  const commentId = await post(owner, `/api/songs/${songId}/comments`, { body: "Buy my beats" });
  const { url: ipfsUrl } = await uploadAudio(request, owner);
  const put = await request.put(`/api/tracks/${trackId}/upload`, { headers: owner, data: { ipfsUrl, rightsVersion: LICENCE_VERSION } });
  expect(put.status()).toBe(200);
  const reporter = await sessionHeaders(randomUUID(), json);
  for (const [targetType, targetId] of [["song", songId], ["track", trackId], ["comment", commentId]])
    await post(reporter, "/api/reports", { targetType, targetId, reason: "copyright", details: `This ${targetType} is mine` });
  return { ownerId, owner, name, songId, trackId, drumsId, commentId, ipfsUrl };
}

async function fillWhy(dialog: Locator) {
  await dialog.getByLabel("It is illegal").check();
  await dialog.getByLabel("Which law or rule").fill(WHY.basis);
  await dialog.getByLabel(/^Why/).fill(WHY.facts);
}

async function admin() {
  const id = randomUUID();
  setAdmin(id);
  return { id, headers: await sessionHeaders(id, json) };
}

test("moderation API: a normal user gets nothing, with the role it works, without it again it stops", async ({ request }) => {
  const { songId, owner } = await reportedSong(request);
  const { id, headers } = await admin();
  const takedown = { action: "takedown", targetType: "song", targetId: songId, reason: "copyright", ...WHY };
  const tryAll = async (h: Record<string, string>) => [
    ...(await Promise.all(["notices", "reports", "takedowns", "log", "closed_notices"].map((l) => request.get(`${API}?list=${l}`, { headers: h })))),
    await request.post(API, { headers: h, data: takedown }),
  ];
  for (const [h, status, error] of [
    [json, 401, "Unauthorized"],
    [owner, 403, "Admins only"],
    [{ ...headers, "sec-fetch-site": "cross-site" }, 403, "Cross-site request"],
  ] as const) {
    for (const res of await tryAll(h)) {
      expect(res.status()).toBe(status);
      expect(await res.json()).toEqual({ error });
    }
  }
  expect((await request.get(`/api/songs/${songId}`)).status()).toBe(200);

  expect((await request.get(`${API}?list=reports`, { headers })).status()).toBe(200);
  setAdmin(id, false); // same session, role gone
  for (const res of await tryAll(headers)) expect(res.status()).toBe(403);
  expect((await request.get(`/api/songs/${songId}`)).status()).toBe(200);
});

test("taken-down content is gone from every public route, for its owner too", async ({ request }) => {
  const { songId, trackId, drumsId, commentId, owner, ownerId, name, ipfsUrl } = await reportedSong(request);
  const { headers } = await admin();
  const decide = async (data: object) => {
    const res = await request.post(API, { headers, data });
    expect(res.status()).toBe(200);
    return res.json();
  };
  const read = async (url: string) => (await request.get(url)).json();
  const ids = async (url: string) => ((await read(url)) as { id: number }[]).map((r) => r.id);
  const upload = { ipfsUrl, rightsVersion: LICENCE_VERSION };

  await decide({ action: "takedown", targetType: "comment", targetId: commentId, reason: "spam", ...WHY });
  expect(await ids(`/api/songs/${songId}/comments`)).toEqual([]);

  expect(await decide({ action: "takedown", targetType: "track", targetId: trackId, reason: "copyright", ...WHY, deleteFiles: true, files: ipfsUrl })).toEqual({
    files: { deleted: 1, keptInUse: 0, failed: 0 },
  });
  expect((await request.get(ipfsUrl)).status()).toBe(404);
  expect(((await read(`/api/songs/${songId}`)) as { tracks: { id: number }[] }).tracks.map((t) => t.id)).toEqual([drumsId]);
  expect(await ids("/api/tracks")).not.toContain(trackId);
  expect((await request.put(`/api/tracks/${trackId}/upload`, { headers: owner, data: upload })).status()).toBe(404);
  expect((await request.delete(`/api/tracks/${trackId}`, { headers: owner })).status()).toBe(404);

  await decide({ action: "takedown", targetType: "song", targetId: songId, reason: "copyright", ...WHY });
  expect(await ids("/api/songs")).not.toContain(songId);
  expect(await ids(`/api/songs?creator=${ownerId}`)).toEqual([]);
  expect(await ids("/api/tracks")).not.toContain(drumsId);
  expect(await ids(`/api/songs/${songId}/comments`)).toEqual([]);
  expect(await (await request.get(`/song/${songId}`)).text()).not.toContain(name);
  const gone = [
    request.get(`/api/songs/${songId}`),
    request.patch(`/api/songs/${songId}`, { headers: owner, data: { name: "Back again" } }),
    request.delete(`/api/songs/${songId}`, { headers: owner }),
    request.post(`/api/songs/${songId}/fork`, { headers: owner }),
    request.post(`/api/songs/${songId}/comments`, { headers: owner, data: { body: "Why?" } }),
    request.post("/api/tracks", { headers: owner, data: { songId, instrument: "Bass" } }),
    request.put(`/api/tracks/${drumsId}/claim`, { headers: owner }),
    request.delete(`/api/tracks/${drumsId}`, { headers: owner }),
  ];
  for (const res of await Promise.all(gone)) expect([res.url(), res.status()]).toEqual([res.url(), 404]);

  await decide({ action: "restore", targetType: "song", targetId: songId });
  expect((await request.get(`/api/songs/${songId}`)).status()).toBe(200);
  // The track was taken down on its own and stays down.
  expect(((await read(`/api/songs/${songId}`)) as { tracks: { id: number }[] }).tracks.map((t) => t.id)).toEqual([drumsId]);
});

test("admin page: a normal user sees the 404 page and nothing of the queue", async ({ page, context, request, baseURL }) => {
  const { name } = await reportedSong(request);
  await page.goto("/admin");
  await expect(page.getByText("Sign in to open this page.")).toBeVisible({ timeout: 30_000 });
  await context.addCookies([await sessionCookie(randomUUID(), baseURL!)]);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Moderation" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open reports" })).toHaveCount(0);
  await expect(page.getByText(name)).toHaveCount(0);
});

test("admin page: dismiss, take down with files, restore, log", async ({ page, context, request, baseURL }) => {
  const { name, songId, trackId, owner } = await reportedSong(request);
  const { id, headers } = await admin();
  // Specs run in parallel and share the database: with a page of older reports ours may not be on
  // the first one, so close every other report first.
  const mine = async () => {
    for (;;) {
      const { items } = (await (await request.get(`${API}?list=reports`, { headers })).json()) as {
        items: { target: { songId: number | null; type: string; id: number }; lastReportId: number }[];
      };
      const others = items.filter((i) => i.target.songId !== songId);
      if (items.some((i) => i.target.songId === songId) || others.length === 0) return;
      for (const { target, lastReportId } of others)
        await request.post(API, { headers, data: { action: "dismiss", targetType: target.type, targetId: target.id, lastReportId } });
    }
  };
  await mine();
  await context.addCookies([await sessionCookie(id, baseURL!)]);
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Moderation" })).toBeVisible({ timeout: 30_000 });
  const item = (title: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title }) });

  const comment = item(`Comment on "${name}"`);
  await expect(comment.getByText("Buy my beats")).toBeVisible();
  await expect(comment.getByText("This comment is mine")).toBeVisible();
  await comment.getByRole("button", { name: "Dismiss" }).click();
  await page.getByRole("dialog", { name: "Dismiss reports" }).getByRole("button", { name: "Dismiss reports" }).click();
  await expect(comment).toHaveCount(0);

  const track = item(`Bass on "${name}"`);
  // The uploaded test bytes are no real recording (a playable one: last test).
  await expect(track.getByText("The audio could not be loaded.")).toBeVisible();
  await track.getByRole("button", { name: "Take down" }).click();
  const dialog = page.getByRole("dialog", { name: "Take down" });
  await expect(dialog.getByLabel(/without permission/)).toBeChecked(); // what the reports say
  await expect(dialog.getByRole("checkbox")).not.toBeChecked(); // deleting files is a choice
  await dialog.getByRole("checkbox").check();
  await dialog.getByLabel(/^Note/).fill("Label sent proof");
  await expect(dialog.getByRole("button", { name: "Take down" })).toBeDisabled(); // not without reasons
  await fillWhy(dialog);
  await dialog.getByRole("button", { name: "Take down" }).click();
  await expect(track).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Moderation" })).toBeFocused();
  const song = (await (await request.get(`/api/songs/${songId}`)).json()) as { tracks: { id: number }[] };
  expect(song.tracks.map((t) => t.id)).not.toContain(trackId);
  const told = (await (await request.get("/api/notifications", { headers: owner })).json()) as { message: string }[];
  expect(told[0].message).toMatch(/^Your Bass track on ".+" was taken down\. Reason: .+ Its files were removed from the track\.$/);

  await page.getByRole("button", { name: "Taken down" }).click();
  await expect(track.getByText("We host none of its files.")).toBeVisible();
  await expect(track.getByRole("button", { name: "Delete files" })).toHaveCount(0);
  await track.getByRole("button", { name: "Restore" }).click();
  await page.getByRole("dialog", { name: "Restore" }).getByRole("button", { name: "Restore" }).click();
  await expect(track).toHaveCount(0);

  await page.getByRole("button", { name: "Log", exact: true }).click();
  const log = page.getByRole("listitem").filter({ hasText: `Bass on "${name}"` });
  await expect(log).toHaveCount(3);
  await expect(log.nth(0)).toContainText("Restored by E2E admin");
  await expect(log.nth(1)).toContainText("Files deleted by E2E admin");
  await expect(log.nth(2)).toContainText("Note: Label sent proof");

  // Phone width: nothing scrolls sideways.
  await page.setViewportSize({ width: 360, height: 780 });
  for (const tab of ["Legal notices", "Open reports", "Taken down", "Log", "Closed notices"]) {
    const button = page.getByRole("button", { name: tab, exact: true });
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  }
});

test("admin page: a failed decision stays open, a failed list can be retried", async ({ page, context, baseURL }) => {
  const { id } = await admin();
  await context.addCookies([await sessionCookie(id, baseURL!)]);
  const target = {
    type: "song", id: 1, exists: true, label: "Loop", songId: 1, songName: "Loop", uploaderName: null,
    audioUrl: "https://gateway.pinata.cloud/ipfs/bafye2e", mayBeInMix: false, isDown: false, songIsDown: false, filesLocked: true, files: "",
  };
  const reports = [{ id: 7, reason: "spam", details: null, createdAt: 1_800_000_000, audioReplaced: false }];
  // One second of silence, 8 kHz mono.
  const wav = Buffer.alloc(44 + 8000, 128);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + 8000, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(8000, 40);
  await page.route("**/ipfs/bafye2e", (r) => r.fulfill({ body: wav, contentType: "audio/wav" }));
  let list = 500;
  await page.route(`**${API}*`, (r) =>
    r.request().method() === "POST"
      ? r.fulfill({ status: 409, json: { error: "Already taken down" } })
      : list === 500
        ? r.fulfill({ status: 500, json: {} })
        : r.fulfill({ json: { items: [{ target, reports, reportCount: 1, reportedByOthers: false, lastReportId: 7 }], more: false } })
  );
  await page.goto("/admin");
  const retry = page.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible({ timeout: 30_000 });
  list = 200;
  await retry.click();
  const audio = page.locator("audio");
  await expect(audio).toBeVisible();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.duration)).toBe(1);
  await page.getByRole("button", { name: "Take down", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Take down" });
  await expect(dialog.getByRole("checkbox")).toBeDisabled(); // may be minted: the files stay
  await dialog.getByLabel(/^Note/).fill("Half written");
  await fillWhy(dialog);
  // Only the admin reported it, so nothing is picked for them.
  await expect(dialog.getByRole("button", { name: "Take down" })).toBeDisabled();
  await dialog.getByLabel("We found it ourselves").check();
  await dialog.getByRole("button", { name: "Take down" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/changed in the meantime/);
  await expect(dialog.getByLabel(/^Note/)).toHaveValue("Half written");
});
