import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { sessionCookie, sessionHeaders } from "./auth";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6).
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.178" } });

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

test("the playhead settles where playback stops; mute stays with its track across a reorder", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000); // cold `next dev` compiles the song page and the upload routes
  const ownerId = randomUUID();
  const owner = await sessionHeaders(ownerId, { "content-type": "application/json" });
  const created = await request.post("/api/songs", { headers: owner, data: { name: "DAW", duration: 30, bpm: 120 } });
  expect(created.status()).toBe(201);
  const song = (await created.json()) as { id: number };
  for (const instrument of ["Bass", "Drums"]) {
    const res = await request.post("/api/tracks", { headers: owner, data: { songId: song.id, instrument } });
    expect(res.status()).toBe(201);
  }
  await context.addCookies([await sessionCookie(ownerId, baseURL!)]);
  await page.goto(`/song/${song.id}`);

  const handles = page.getByTitle("Drag to reorder");
  await expect(handles).toHaveCount(2);
  const chooser = page.waitForEvent("filechooser");
  await page.getByTitle("Upload audio").first().click();
  await (await chooser).setFiles({ name: "bass.wav", mimeType: "audio/wav", buffer: wav() });
  const dialog = page.getByRole("dialog", { name: "Confirm your rights" });
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Upload" }).click();

  const play = page.getByTitle("Play [Space]");
  await expect(play).toBeEnabled({ timeout: 30_000 });
  const time = page.getByTestId("transport-time");
  await expect(time).toHaveText("0:00.0");

  // Plays the one-second file to its end and stays there.
  await play.click();
  await expect(time).toHaveText("0:01.0", { timeout: 10_000 });
  await expect(play).toBeVisible();

  await page.getByTitle("Stop [Home]").click();
  await expect(time).toHaveText("0:00.0");

  // Looping, so a slow run cannot reach the end before the pause.
  await page.getByTitle("Loop off [L]").click();
  await play.click();
  await expect(time).not.toHaveText("0:00.0");
  await page.getByTitle("Pause [Space]").click();
  await expect(play).toBeVisible();
  const held = (await time.textContent())!;
  await page.waitForTimeout(400);
  await expect(time).toHaveText(held);

  const mutes = page.getByRole("button", { name: "M", exact: true });
  const unmuted = (await mutes.first().getAttribute("class"))!;
  await mutes.first().click();
  await expect(mutes.first()).not.toHaveClass(unmuted);
  const muted = (await mutes.first().getAttribute("class"))!;
  const firstRow = () => handles.first().locator("xpath=..").innerText();
  const before = await firstRow();
  await handles.first().dragTo(handles.nth(1));
  await expect.poll(firstRow).not.toBe(before);
  await expect(mutes.nth(1)).toHaveClass(muted);
  await expect(mutes.first()).toHaveClass(unmuted);
});
