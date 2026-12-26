import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { sessionCookie, sessionHeaders } from "./auth";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6), and a
// fake microphone: Chromium plays a beep into getUserMedia.
test.use({
  extraHTTPHeaders: { "x-forwarded-for": "203.0.113.102" },
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

const json = { "content-type": "application/json" };

/** One second of a 440 Hz tone: a real file, because the browser decodes it before uploading. */
function wav(): Buffer {
  const rate = 8000;
  const data = Buffer.alloc(rate * 2);
  for (let i = 0; i < rate; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), i * 2);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** The rights dialog (M6.2): its upload button only works once the box is ticked. */
async function confirmRights(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Confirm your rights" });
  await expect(dialog.getByRole("button", { name: "Upload" })).toBeDisabled();
  // Dialogs sit in the middle of the page, not in its top left corner.
  const box = (await dialog.boundingBox())!;
  const view = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - view.width / 2)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - view.height / 2)).toBeLessThan(2);
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog).toBeHidden();
}

/** A song by one user with a Bass track claimed by a second user and a Drums track still open. */
async function claimedSong(request: APIRequestContext) {
  const ownerId = randomUUID();
  const owner = await sessionHeaders(ownerId, json);
  const claimer = randomUUID();
  const created = await request.post("/api/songs", { headers: owner, data: { name: "Claimed", duration: 30, bpm: 120 } });
  expect(created.status()).toBe(201);
  const song = (await created.json()) as { id: number };
  const add = async (instrument: string) => {
    const res = await request.post("/api/tracks", { headers: owner, data: { songId: song.id, instrument } });
    expect(res.status()).toBe(201);
    return ((await res.json()) as { id: number }).id;
  };
  const bass = await add("Bass");
  const drums = await add("Drums");
  const claim = await request.put(`/api/tracks/${bass}/claim`, { headers: await sessionHeaders(claimer, json) });
  expect(claim.status()).toBe(200);
  const statuses = async () => {
    const { tracks } = (await (await request.get(`/api/songs/${song.id}`)).json()) as {
      tracks: { id: number; status: string }[];
    };
    return Object.fromEntries(tracks.map((t) => [t.id, t.status]));
  };
  return { songId: song.id, owner: ownerId, claimer, bass, drums, statuses };
}

test("a musician uploads into the track they claimed, and only that track (#102)", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000); // cold `next dev` compiles the song page and the upload routes
  const { songId, claimer, bass, drums, statuses } = await claimedSong(request);
  await context.addCookies([await sessionCookie(claimer, baseURL!)]);
  await page.goto(`/song/${songId}`);

  // Two empty tracks, one of them theirs.
  await expect(page.getByTitle("Drag to reorder")).toHaveCount(2);
  await expect(page.getByTitle("Upload audio")).toHaveCount(1);
  await expect(page.getByTitle("Record", { exact: true })).toHaveCount(1);
  await expect(page.getByTitle("Delete track")).toHaveCount(0);
  // Full 24 px targets: the narrow track header used to squeeze them to a sliver.
  for (const title of ["Upload audio", "Record"])
    expect((await page.getByTitle(title, { exact: true }).boundingBox())?.width).toBe(24);

  const chooser = page.waitForEvent("filechooser");
  await page.getByTitle("Upload audio").click();
  await (await chooser).setFiles({ name: "bass.wav", mimeType: "audio/wav", buffer: wav() });
  await confirmRights(page);
  await expect(page.getByText("Track uploaded successfully")).toBeVisible({ timeout: 30_000 });
  expect(await statuses()).toEqual({ [bass]: "uploaded", [drums]: "open" });
});

test("a musician records into the track they claimed (#102)", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  const { songId, claimer, bass, drums, statuses } = await claimedSong(request);
  await context.addCookies([await sessionCookie(claimer, baseURL!)]);
  await page.goto(`/song/${songId}`);

  await page.getByTitle("Record", { exact: true }).click();
  await expect(page.getByText(/^REC 0:0[1-9]/)).toBeVisible();
  await page.getByTitle("Stop recording").click();
  await confirmRights(page);
  await expect(page.getByText("Recording uploaded")).toBeVisible({ timeout: 30_000 });
  expect(await statuses()).toEqual({ [bass]: "uploaded", [drums]: "open" });
});

test("a take that starts after a file arrived can be stopped and does not replace the file (#102)", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const { songId, claimer, bass } = await claimedSong(request);
  await context.addCookies([await sessionCookie(claimer, baseURL!)]);
  // The browser's permission question stays open until the test answers it.
  await page.addInitScript(() => {
    const w = window as unknown as { allowMic: () => void; mic?: MediaStream };
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const answered = new Promise<void>((resolve) => (w.allowMic = resolve));
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      await answered;
      return (w.mic = await real(constraints));
    };
  });
  await page.goto(`/song/${songId}`);
  const audioOf = async () => {
    const { tracks } = (await (await request.get(`/api/songs/${songId}`)).json()) as {
      tracks: { id: number; ipfsUrl: string | null }[];
    };
    return tracks.find((t) => t.id === bass)?.ipfsUrl;
  };

  await page.getByTitle("Record", { exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTitle("Upload audio").click();
  await (await chooser).setFiles({ name: "bass.wav", mimeType: "audio/wav", buffer: wav() });
  await confirmRights(page);
  await expect(page.getByText("Track uploaded successfully")).toBeVisible({ timeout: 30_000 });
  const uploaded = await audioOf();
  expect(uploaded).toBeTruthy();

  await page.evaluate(() => (window as unknown as { allowMic: () => void }).allowMic());
  await page.getByTitle("Stop recording").click();
  await expect(page.getByText("This track already has audio")).toBeVisible();
  await expect(page.getByTitle("Stop recording")).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { mic: MediaStream }).mic.getTracks().map((t) => t.readyState))
  ).toEqual(["ended"]);
  expect(await audioOf()).toBe(uploaded);
});

test("deleting a track during its take releases the microphone", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  const { songId, owner } = await claimedSong(request);
  await context.addCookies([await sessionCookie(owner, baseURL!)]);
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) =>
      ((window as unknown as { mic: MediaStream }).mic = await real(constraints));
  });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`/song/${songId}`);

  await page.getByTitle("Record", { exact: true }).first().click();
  await expect(page.getByTitle("Stop recording")).toBeVisible();
  await page.getByTitle("Delete track").first().click({ force: true });
  await expect(page.getByTitle("Drag to reorder")).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { mic: MediaStream }).mic.getTracks().map((t) => t.readyState)))
    .toEqual(["ended"]);
});

test("someone who claimed nothing gets no upload or record button", async ({ page, context, request, baseURL }) => {
  const { songId } = await claimedSong(request);
  await context.addCookies([await sessionCookie(randomUUID(), baseURL!)]);
  await page.goto(`/song/${songId}`);
  await expect(page.getByTitle("Drag to reorder")).toHaveCount(2);
  await expect(page.getByTitle("Upload audio")).toHaveCount(0);
  await expect(page.getByTitle("Record", { exact: true })).toHaveCount(0);
});

test("without the rights confirmation nothing leaves the browser (M6.2)", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  const { songId, claimer, bass, statuses } = await claimedSong(request);
  await context.addCookies([await sessionCookie(claimer, baseURL!)]);
  const uploads: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" && /\/api\/(uploads|storage|tracks)/.test(r.url())) uploads.push(r.url());
  });
  await page.goto(`/song/${songId}`);
  const dialog = page.getByRole("dialog", { name: "Confirm your rights" });
  const pick = async () => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByTitle("Upload audio").click();
    await (await chooser).setFiles({ name: "bass.wav", mimeType: "audio/wav", buffer: wav() });
    await expect(dialog).toBeVisible();
  };

  await pick();
  await dialog.getByRole("checkbox").check();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // The same file again: the dialog comes back, unticked.
  await pick();
  await expect(dialog.getByRole("checkbox")).not.toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  // A take is the only copy: Escape keeps it, however often; only the button discards it.
  await page.getByTitle("Record", { exact: true }).click();
  await expect(page.getByText(/^REC 0:0[1-9]/)).toBeVisible();
  await page.getByTitle("Stop recording").click();
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Discard recording" }).click();
  await expect(dialog).toBeHidden();

  expect(uploads).toEqual([]);
  expect((await statuses())[bass]).toBe("editing");
});

test("a take survives a failed upload and can be sent again (M6.2)", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  const { songId, claimer, bass, drums, statuses } = await claimedSong(request);
  await context.addCookies([await sessionCookie(claimer, baseURL!)]);
  await page.goto(`/song/${songId}`);
  const dialog = page.getByRole("dialog", { name: "Confirm your rights" });
  await page.route("**/api/tracks/*/upload", (route) => route.abort(), { times: 1 });

  await page.getByTitle("Record", { exact: true }).click();
  await expect(page.getByText(/^REC 0:0[1-9]/)).toBeVisible();
  await page.getByTitle("Stop recording").click();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Upload" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The upload failed", { timeout: 30_000 });
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Save a copy" }).click();
  expect((await download).suggestedFilename()).toBe("recording.webm");

  await confirmRights(page);
  await expect(page.getByText("Recording uploaded")).toBeVisible({ timeout: 30_000 });
  expect(await statuses()).toEqual({ [bass]: "uploaded", [drums]: "open" });
});

test("a take confirmed while a file is still uploading does not replace the file (M6.2)", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const { songId, claimer } = await claimedSong(request);
  await context.addCookies([await sessionCookie(claimer, baseURL!)]);
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const answered = new Promise<void>((resolve) => ((window as unknown as { allowMic: () => void }).allowMic = resolve));
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      await answered;
      return real(constraints);
    };
  });
  let letFileLand = () => {};
  const held = new Promise<void>((resolve) => (letFileLand = resolve));
  let attached = 0;
  await page.route("**/api/tracks/*/upload", async (route) => {
    attached++;
    await held;
    await route.continue();
  });
  await page.goto(`/song/${songId}`);
  const dialog = page.getByRole("dialog", { name: "Confirm your rights" });
  const confirmTake = async () => {
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Upload" }).click();
  };

  await page.getByTitle("Record", { exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTitle("Upload audio").click();
  await (await chooser).setFiles({ name: "bass.wav", mimeType: "audio/wav", buffer: wav() });
  await confirmRights(page);
  await expect.poll(() => attached, { timeout: 30_000 }).toBe(1);

  await page.evaluate(() => (window as unknown as { allowMic: () => void }).allowMic());
  await expect(page.getByText(/^REC 0:0[1-9]/)).toBeVisible();
  await page.getByTitle("Stop recording").click();
  await confirmTake();
  await expect(dialog.getByRole("alert")).toContainText("still uploading");
  letFileLand();
  await expect(page.getByText("Track uploaded successfully")).toBeVisible({ timeout: 30_000 });
  await confirmTake();
  await expect(dialog.getByRole("alert")).toContainText("already has audio");
  expect(attached).toBe(1);
});

test("Escape on a file's dialog brings up the failed take that waits behind it (M6.2)", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  const owner = randomUUID();
  const headers = await sessionHeaders(owner, { "content-type": "application/json" });
  const song = (await (
    await request.post("/api/songs", { headers, data: { name: "Two tracks", duration: 30, bpm: 120 } })
  ).json()) as { id: number };
  for (const instrument of ["Bass", "Drums"])
    expect((await request.post("/api/tracks", { headers, data: { songId: song.id, instrument } })).ok()).toBe(true);
  await context.addCookies([await sessionCookie(owner, baseURL!)]);
  let failTake = () => {};
  const held = new Promise<void>((resolve) => (failTake = resolve));
  let attached = 0;
  await page.route("**/api/tracks/*/upload", async (route) => {
    attached++;
    await held;
    await route.abort();
  });
  await page.goto(`/song/${song.id}`);
  const dialog = page.getByRole("dialog", { name: "Confirm your rights" });

  await page.getByTitle("Record", { exact: true }).first().click();
  await expect(page.getByText(/^REC 0:0[1-9]/)).toBeVisible();
  await page.getByTitle("Stop recording").click();
  await confirmRights(page);
  await expect.poll(() => attached, { timeout: 30_000 }).toBe(1);

  const chooser = page.waitForEvent("filechooser");
  await page.getByTitle("Upload audio").last().click();
  await (await chooser).setFiles({ name: "drums.wav", mimeType: "audio/wav", buffer: wav() });
  await expect(dialog).toContainText("drums.wav");
  const failed = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/upload"));
  failTake();
  await failed;
  // Let the page handle the failure, so the take really waits behind the file.
  await page.waitForTimeout(300);
  await expect(dialog).toContainText("drums.wav");

  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("your new recording");
  await expect(dialog.getByRole("alert")).toContainText("Save a copy to keep your recording.");
  await dialog.getByRole("button", { name: "Discard recording" }).click();
  await expect(dialog).toBeHidden();
});
