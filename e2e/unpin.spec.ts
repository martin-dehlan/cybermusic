import { test, expect, type APIRequestContext } from "@playwright/test";
import { SEED } from "./global-setup";
import { sessionHeaders } from "./auth";
import { uploadAudio, uploadMetadata } from "./upload-helpers";
import { LICENCE_VERSION } from "../src/lib/licence";

// Delete = unpin (#26), against the Pinata mock: the mock gateway 404s once a file is unpinned.
let AUTH: Record<string, string>;
test.beforeAll(async () => {
  AUTH = await sessionHeaders(SEED.userId, { "content-type": "application/json" });
});
// Own rate-limit bucket per test (keyed by client IP): together they sign more uploads than one
// client may in a minute.
// The line number, not a counter: every parallel worker would start its own counter at 1.
test.beforeEach(({}, testInfo) => {
  AUTH = { ...AUTH, "x-forwarded-for": `198.51.100.${testInfo.line}` };
});

async function song(request: APIRequestContext, name: string) {
  const res = await request.post("/api/songs", { headers: AUTH, data: { name, duration: 60, bpm: 100 } });
  expect(res.status()).toBe(201);
  return (await res.json()) as { id: number };
}
async function trackWithAudio(request: APIRequestContext, songId: number) {
  const t = await request.post("/api/tracks", { headers: AUTH, data: { songId, instrument: "Bass" } });
  const track = (await t.json()) as { id: number };
  const audio = await uploadAudio(request, AUTH);
  const put = await request.put(`/api/tracks/${track.id}/upload`, { headers: AUTH, data: { ipfsUrl: audio.url, rightsVersion: LICENCE_VERSION } });
  expect(put.status()).toBe(200);
  return { track, audio };
}

test("deleting a track unpins its audio", async ({ request }) => {
  const s = await song(request, "Unpin track");
  const { track, audio } = await trackWithAudio(request, s.id);
  expect((await request.get(audio.url)).status()).toBe(200);

  expect((await request.delete(`/api/tracks/${track.id}`, { headers: AUTH })).status()).toBe(200);
  expect((await request.get(audio.url)).status()).toBe(404);
});

test("replacing a take unpins the old one", async ({ request }) => {
  const s = await song(request, "Unpin retake");
  const { track, audio: first } = await trackWithAudio(request, s.id);
  const second = await uploadAudio(request, AUTH);
  await request.put(`/api/tracks/${track.id}/upload`, { headers: AUTH, data: { ipfsUrl: second.url, rightsVersion: LICENCE_VERSION } });
  expect((await request.get(first.url)).status()).toBe(404);
  expect((await request.get(second.url)).status()).toBe(200);
});

test("deleting a song unpins its tracks, but not files a fork still uses", async ({ request }) => {
  const s = await song(request, "Unpin song");
  const { audio } = await trackWithAudio(request, s.id);

  // Cover through the real flow, then fork: the fork copies the cover URL.
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const sign = await request.post("/api/uploads", {
    headers: AUTH,
    data: { kind: "image", mimeType: "image/png", size: png.length },
  });
  const ticket = (await sign.json()) as { uploadId: string; url: string; fields: Record<string, string> };
  const put = await request.post(ticket.url, {
    multipart: { ...ticket.fields, file: { name: "c.png", mimeType: "image/png", buffer: png } },
  });
  const fileId = ((await put.json()) as { data: { id: string } }).data.id;
  const cover = (await (
    await request.post(`/api/uploads/${ticket.uploadId}/complete`, { headers: AUTH, data: { fileId } })
  ).json()) as { url: string };
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { image: cover.url } })).status()).toBe(200);
  expect((await request.post(`/api/songs/${s.id}/fork`, { headers: AUTH })).status()).toBe(201);

  expect((await request.delete(`/api/songs/${s.id}`, { headers: AUTH })).status()).toBe(200);
  expect((await request.get(audio.url)).status()).toBe(404);
  expect((await request.get(cover.url)).status()).toBe(200); // the fork still shows it
});

test("replacing a song's mix unpins the old mix", async ({ request }) => {
  const s = await song(request, "Unpin remix");
  const first = await uploadAudio(request, AUTH);
  const second = await uploadAudio(request, AUTH);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { ipfs_url: first.url } })).status()).toBe(200);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { ipfs_url: second.url } })).status()).toBe(200);
  expect((await request.get(first.url)).status()).toBe(404);
  expect((await request.get(second.url)).status()).toBe(200);
});

test("a minted song keeps its files: no status change, no replacement, no delete", async ({ request }) => {
  const s = await song(request, "Minted keeps files");
  const mix = await uploadAudio(request, AUTH);
  const other = await uploadAudio(request, AUTH);
  await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { ipfs_url: mix.url } });
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { status: "minted" } })).status()).toBe(400); // no metadata yet
  const meta = await uploadMetadata(request, AUTH);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { status: "minted", meta_url: meta.url } })).status()).toBe(200);

  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { status: "draft" } })).status()).toBe(409);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { ipfs_url: other.url } })).status()).toBe(409);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { name: "Renamed is fine" } })).status()).toBe(200);
  expect((await request.delete(`/api/songs/${s.id}`, { headers: AUTH })).status()).toBe(400);
  expect((await request.get(mix.url)).status()).toBe(200);
});

test("a song with NFT metadata counts as possibly minted (#104): files and tracks frozen, no delete, only on to minted", async ({
  request,
}) => {
  const s = await song(request, "Meta keeps files");
  const { track, audio: take } = await trackWithAudio(request, s.id);
  const mix = await uploadAudio(request, AUTH);
  const meta = await uploadMetadata(request, AUTH);
  const patch = (data: unknown) => request.patch(`/api/songs/${s.id}`, { headers: AUTH, data });
  expect((await patch({ status: "uploaded", ipfs_url: mix.url })).status()).toBe(200);
  expect((await patch({ status: "meta" })).status()).toBe(400);
  expect((await patch({ status: "meta", meta_url: "https://gateway.example/ipfs/bafkreinotyours" })).status()).toBe(403);
  expect((await patch({ status: "meta", meta_url: meta.url })).status()).toBe(200);

  expect((await request.delete(`/api/songs/${s.id}`, { headers: AUTH })).status()).toBe(400);
  expect((await patch({ ipfs_url: take.url })).status()).toBe(409);
  expect((await patch({ status: "open" })).status()).toBe(409);
  // The token's metadata lists every track's audio: no retake, no track delete.
  expect((await request.put(`/api/tracks/${track.id}/upload`, { headers: AUTH, data: { ipfsUrl: mix.url, rightsVersion: LICENCE_VERSION } })).status()).toBe(409);
  expect((await request.delete(`/api/tracks/${track.id}`, { headers: AUTH })).status()).toBe(409);
  expect((await request.post("/api/tracks", { headers: AUTH, data: { songId: s.id, instrument: "Drums" } })).status()).toBe(409);
  const retried = await uploadMetadata(request, AUTH);
  expect((await patch({ meta_url: retried.url })).status()).toBe(200); // a retried mint writes it again
  expect((await patch({ status: "minted" })).status()).toBe(200);
  for (const f of [mix, take, meta]) expect((await request.get(f.url)).status()).toBe(200);
});
