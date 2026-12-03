import { test, expect, type APIRequestContext } from "@playwright/test";
import { SEED } from "./global-setup";
import { sessionHeaders } from "./auth";
import { uploadAudio } from "./upload-helpers";

// Delete = unpin (#26), against the Pinata mock: the mock gateway 404s once a file is unpinned.
let AUTH: Record<string, string>;
test.beforeAll(async () => {
  AUTH = await sessionHeaders(SEED.userId, { "content-type": "application/json" });
});

const META = "https://gateway.example/ipfs/bafkreimetadataexample";

async function song(request: APIRequestContext, name: string) {
  const res = await request.post("/api/songs", { headers: AUTH, data: { name, duration: 60, bpm: 100 } });
  expect(res.status()).toBe(201);
  return (await res.json()) as { id: number };
}
async function trackWithAudio(request: APIRequestContext, songId: number) {
  const t = await request.post("/api/tracks", { headers: AUTH, data: { songId, instrument: "Bass" } });
  const track = (await t.json()) as { id: number };
  const audio = await uploadAudio(request, AUTH);
  const put = await request.put(`/api/tracks/${track.id}/upload`, { headers: AUTH, data: { ipfsUrl: audio.url } });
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
  await request.put(`/api/tracks/${track.id}/upload`, { headers: AUTH, data: { ipfsUrl: second.url } });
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
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { status: "minted", meta_url: META } })).status()).toBe(200);

  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { status: "draft" } })).status()).toBe(409);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { ipfs_url: other.url } })).status()).toBe(409);
  expect((await request.patch(`/api/songs/${s.id}`, { headers: AUTH, data: { name: "Renamed is fine" } })).status()).toBe(200);
  expect((await request.delete(`/api/songs/${s.id}`, { headers: AUTH })).status()).toBe(400);
  expect((await request.get(mix.url)).status()).toBe(200);
});

test("a song with NFT metadata counts as possibly minted (#104): files frozen, no delete, only on to minted", async ({ request }) => {
  const s = await song(request, "Meta keeps files");
  const mix = await uploadAudio(request, AUTH);
  const other = await uploadAudio(request, AUTH);
  const patch = (data: unknown) => request.patch(`/api/songs/${s.id}`, { headers: AUTH, data });
  expect((await patch({ status: "uploaded", ipfs_url: mix.url })).status()).toBe(200);
  expect((await patch({ status: "meta" })).status()).toBe(400);
  expect((await patch({ status: "meta", meta_url: META })).status()).toBe(200);

  expect((await request.delete(`/api/songs/${s.id}`, { headers: AUTH })).status()).toBe(400);
  expect((await patch({ ipfs_url: other.url })).status()).toBe(409);
  expect((await patch({ status: "open" })).status()).toBe(409);
  expect((await patch({ meta_url: `${META}2` })).status()).toBe(200); // a retried mint writes it again
  expect((await patch({ status: "minted" })).status()).toBe(200);
  expect((await request.get(mix.url)).status()).toBe(200);
});
