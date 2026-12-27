import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { sessionCookie, sessionHeaders } from "./auth";
import { uploadAudio } from "./upload-helpers";
import { LICENCE_VERSION } from "../src/lib/licence";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6).
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.142" } });

const json = { "content-type": "application/json" };

/** A song by a new user with an uploaded Bass track, an empty Drums track and a comment. */
async function reportableSong(request: APIRequestContext) {
  const ownerId = randomUUID();
  const headers = await sessionHeaders(ownerId, json);
  const post = async (url: string, data: unknown) => {
    const res = await request.post(url, { headers, data });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: number }).id;
  };
  const songId = await post("/api/songs", { name: "Reportable", duration: 30, bpm: 120 });
  const trackId = await post("/api/tracks", { songId, instrument: "Bass" });
  await post("/api/tracks", { songId, instrument: "Drums" });
  const commentId = await post(`/api/songs/${songId}/comments`, { body: "Buy my beats" });
  const { url: ipfsUrl } = await uploadAudio(request, headers);
  const put = await request.put(`/api/tracks/${trackId}/upload`, { headers, data: { ipfsUrl, rightsVersion: LICENCE_VERSION } });
  expect(put.status()).toBe(200);
  return { ownerId, songId, trackId, commentId };
}

/** What the reporter has on record, from their own data export. */
async function reportsOf(request: APIRequestContext, userId: string) {
  // After a long UI part the idle connection may just have been closed (ECONNRESET): try again once.
  const res = await request.get("/api/users/me/export", { headers: await sessionHeaders(userId), maxRetries: 1 });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { reports: unknown[] }).reports;
}

test("report API: needs a same-site session, a real target and a valid reason", async ({ request }) => {
  const { songId } = await reportableSong(request);
  const user = randomUUID();
  const report = { targetType: "song", targetId: songId, reason: "spam" };
  const post = async (data: unknown, extra: Record<string, string> = {}) =>
    request.post("/api/reports", { headers: await sessionHeaders(user, { ...json, ...extra }), data });

  expect((await request.post("/api/reports", { headers: json, data: report })).status()).toBe(401);
  expect((await post(report, { "sec-fetch-site": "cross-site" })).status()).toBe(403);
  expect((await post({ ...report, reason: "other" })).status()).toBe(400);
  expect((await post({ ...report, targetId: 88888888 })).status()).toBe(404);
  expect(await reportsOf(request, user)).toEqual([]);

  const first = await post(report);
  expect(first.status()).toBe(201);
  expect(await first.json()).toEqual({ alreadyReported: false });
  const again = await post(report);
  expect(again.status()).toBe(200);
  expect(await again.json()).toEqual({ alreadyReported: true });
  expect(await reportsOf(request, user)).toHaveLength(1);
});

test("song page: report the song, a track and a comment", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000); // cold `next dev` compiles the song page
  const { songId, trackId, commentId } = await reportableSong(request);
  const user = randomUUID();
  await context.addCookies([await sessionCookie(user, baseURL!)]);
  await page.goto(`/song/${songId}`);

  await page.getByRole("button", { name: "Report", exact: true }).first().click({ timeout: 30_000 });
  const song = page.getByRole("dialog", { name: "Report song" });
  const send = song.getByRole("button", { name: "Send report" });
  await expect(send).toBeDisabled();
  await song.getByLabel("Something else").check();
  await expect(send).toBeDisabled(); // needs details
  await song.getByLabel(/^Details/).fill("Stolen cover art");
  await send.click();
  await expect(page.getByText("Report sent")).toBeVisible();
  await expect(song).toBeHidden();

  // Only the track with audio has the button.
  await expect(page.getByTitle("Report track")).toHaveCount(1);
  await page.getByTitle("Report track").click();
  const track = page.getByRole("dialog", { name: "Report track" });
  await expect(track.getByLabel(/^Details/)).toHaveValue(""); // nothing left from the last report
  await track.getByLabel(/without permission/).check();
  await track.getByRole("button", { name: "Send report" }).click();
  await expect(track).toBeHidden();

  await page.getByRole("button", { name: /^Report comment by/ }).click();
  const comment = page.getByRole("dialog", { name: "Report comment" });
  await expect(comment.getByText("Buy my beats")).toBeVisible();
  await comment.getByLabel("Spam or scam").check();
  await comment.getByRole("button", { name: "Send report" }).click();
  await expect(comment).toBeHidden();

  // The buttons in the song header wrap on a phone instead of widening the page.
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.getByTitle("Report this song")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  expect(await reportsOf(request, user)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ targetType: "song", targetId: songId, reason: "other", details: "Stolen cover art" }),
      expect.objectContaining({ targetType: "track", targetId: trackId, reason: "copyright", details: null }),
      expect.objectContaining({ targetType: "comment", targetId: commentId, reason: "spam", details: null }),
    ])
  );
});

test("song page: a failed report stays open with its text", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  const { songId } = await reportableSong(request);
  await context.addCookies([await sessionCookie(randomUUID(), baseURL!)]);
  await page.route("**/api/reports", (r) => r.fulfill({ status: 429, json: { error: "Too many reports" } }));
  await page.goto(`/song/${songId}`);
  await page.getByTitle("Report this song").click({ timeout: 30_000 });
  const dialog = page.getByRole("dialog", { name: "Report song" });
  await dialog.getByLabel("Spam or scam").check();
  await dialog.getByLabel(/^Details/).fill("An ad");
  await dialog.getByRole("button", { name: "Send report" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/several reports/);
  await expect(dialog.getByLabel(/^Details/)).toHaveValue("An ad");
});

for (const late of [
  { status: 201, toast: "Report sent" },
  { status: 500, toast: "The report could not be sent. Try again." },
]) {
  test(`song page: a late ${late.status} does not touch the next report`, async ({ page, context, request, baseURL }) => {
    test.setTimeout(60_000);
    const { songId } = await reportableSong(request);
    await context.addCookies([await sessionCookie(randomUUID(), baseURL!)]);
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route("**/api/reports", async (r) => {
      await answered;
      await r.fulfill({ status: late.status, json: { alreadyReported: false } });
    });
    await page.goto(`/song/${songId}`);
    await page.getByTitle("Report this song").click({ timeout: 30_000 });
    const song = page.getByRole("dialog", { name: "Report song" });
    await song.getByLabel("Spam or scam").check();
    await song.getByRole("button", { name: "Send report" }).click();
    await expect(song.getByRole("button", { name: "Sending..." })).toBeVisible();
    await song.getByRole("button", { name: "Cancel" }).click();

    await page.getByTitle("Report track").click();
    const track = page.getByRole("dialog", { name: "Report track" });
    await track.getByLabel(/^Details/).fill("Half written");
    answer();
    await expect(page.getByText(late.toast)).toBeVisible();
    await expect(track.getByLabel(/^Details/)).toHaveValue("Half written");
  });
}

test("song page: your own content has no report button; signed out it asks you to sign in", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const { ownerId, songId } = await reportableSong(request);
  await page.goto(`/song/${songId}`);
  await page.getByTitle("Report this song").click({ timeout: 30_000 });
  await expect(page.getByRole("dialog").getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");

  await context.addCookies([await sessionCookie(ownerId, baseURL!)]);
  await page.goto(`/song/${songId}`);
  await expect(page.getByRole("button", { name: "+ Add track" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Buy my beats")).toBeVisible();
  await expect(page.getByTitle("Delete track")).toHaveCount(2);
  await expect(page.getByTitle(/^Report/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /report/i })).toHaveCount(0);
});
