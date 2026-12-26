import { test, expect, type APIRequestContext } from "@playwright/test";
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

/** A song by one user with a Bass track claimed by a second user and a Drums track still open. */
async function claimedSong(request: APIRequestContext) {
  const owner = await sessionHeaders(randomUUID(), json);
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
  return { songId: song.id, claimer, bass, drums, statuses };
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
  await expect(page.getByText("Recording uploaded")).toBeVisible({ timeout: 30_000 });
  expect(await statuses()).toEqual({ [bass]: "uploaded", [drums]: "open" });
});

test("someone who claimed nothing gets no upload or record button", async ({ page, context, request, baseURL }) => {
  const { songId } = await claimedSong(request);
  await context.addCookies([await sessionCookie(randomUUID(), baseURL!)]);
  await page.goto(`/song/${songId}`);
  await expect(page.getByTitle("Drag to reorder")).toHaveCount(2);
  await expect(page.getByTitle("Upload audio")).toHaveCount(0);
  await expect(page.getByTitle("Record", { exact: true })).toHaveCount(0);
});
