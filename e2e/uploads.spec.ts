import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { SEED } from "./global-setup";
import { sessionHeaders } from "./auth";
import { uploadAudio } from "./upload-helpers";
import { LICENCE_VERSION } from "../src/lib/licence";

// Own rate-limit bucket (keyed by client IP), apart from the other specs that upload.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.67" } });

// Runs against the Pinata mock (no PINATA_JWT in the e2e server): same three steps as live.
test.describe("Direct uploads (Pinata mock)", () => {
  let AUTH: Record<string, string>;
  test.beforeAll(async () => {
    AUTH = await sessionHeaders(SEED.userId, { "content-type": "application/json" });
  });

  test("sign, upload to the signed URL, complete, play back, attach to a track", async ({ request }) => {
    const bytes = Buffer.from("fake-opus-bytes-for-e2e");

    const sign = await request.post("/api/uploads", {
      headers: AUTH,
      data: { kind: "audio", mimeType: "audio/webm", size: bytes.length },
    });
    expect(sign.status()).toBe(201);
    const ticket = (await sign.json()) as { uploadId: string; url: string; fields: Record<string, string> };

    // The signed URL needs no session, like Pinata's.
    const put = await request.post(ticket.url, {
      multipart: { ...ticket.fields, file: { name: "take.webm", mimeType: "audio/webm", buffer: bytes } },
    });
    expect(put.status()).toBe(200);
    const { data } = (await put.json()) as { data: { id: string; cid: string } };

    const done = await request.post(`/api/uploads/${ticket.uploadId}/complete`, {
      headers: AUTH,
      data: { fileId: data.id },
    });
    expect(done.status()).toBe(200);
    const result = (await done.json()) as { cid: string; url: string; size: number };
    expect(result.cid).toBe(data.cid);
    expect(result.size).toBe(bytes.length);

    const play = await request.get(result.url);
    expect(play.status()).toBe(200);
    expect(play.headers()["content-type"]).toBe("audio/webm");
    expect(Buffer.from(await play.body())).toEqual(bytes);

    const attach = await request.put(`/api/tracks/${SEED.trackId}/upload`, {
      headers: AUTH,
      data: { ipfsUrl: result.url, rightsVersion: LICENCE_VERSION },
    });
    expect(attach.status()).toBe(200);
  });

  test("signing needs a session and an allowed type", async ({ request }) => {
    const anon = await request.post("/api/uploads", {
      headers: { "content-type": "application/json" },
      data: { kind: "audio", mimeType: "audio/webm", size: 10 },
    });
    expect(anon.status()).toBe(401);

    const html = await request.post("/api/uploads", {
      headers: AUTH,
      data: { kind: "audio", mimeType: "text/html", size: 10 },
    });
    expect(html.status()).toBe(400);
  });

  test("the upload URL rejects a forged token and the wrong file type", async ({ request }) => {
    const forged = await request.post("/api/storage/mock/upload?t=abc.def", {
      multipart: { network: "public", file: { name: "x.webm", mimeType: "audio/webm", buffer: Buffer.from("x") } },
    });
    expect(forged.status()).toBe(401);

    const sign = await request.post("/api/uploads", {
      headers: AUTH,
      data: { kind: "image", mimeType: "image/png", size: 5 },
    });
    const { url } = (await sign.json()) as { url: string };
    const wrong = await request.post(url, {
      multipart: { file: { name: "x.html", mimeType: "text/html", buffer: Buffer.from("<b>") } },
    });
    expect(wrong.status()).toBe(400);
  });

  test("the old proxy route is gone", async ({ request }) => {
    const res = await request.post("/api/ipfs", { headers: AUTH, data: {} });
    expect(res.status()).toBe(404);
  });
});

test.describe("Storage usage", () => {
  test("reports the quota and grows with an upload", async ({ request }) => {
    // Its own user: other specs upload and delete files of the seed user in parallel.
    const auth = await sessionHeaders(randomUUID(), { "content-type": "application/json" });
    type Usage = { usedBytes: number; reservedBytes: number; quotaBytes: number };
    const before = (await (await request.get("/api/uploads/usage", { headers: auth })).json()) as Usage;
    expect(before.quotaBytes).toBeGreaterThan(0);

    const bytes = Buffer.from("usage-check-".repeat(100));
    await uploadAudio(request, auth, bytes);

    const after = (await (await request.get("/api/uploads/usage", { headers: auth })).json()) as Usage;
    expect(after.usedBytes).toBe(before.usedBytes + bytes.length);
  });

  test("needs a session", async ({ request }) => {
    expect((await request.get("/api/uploads/usage")).status()).toBe(401);
  });
});
