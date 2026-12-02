import { describe, it, expect, beforeEach, vi } from "vitest";
import type { Db } from "@/lib/db";
import { HttpError } from "@/lib/api-error";
import { memoryDb } from "@/lib/testing/memory-db";
import { createUploadSchema, UPLOAD_KINDS } from "../schemas";
import { livePinata, type PinataClient, type PinataFile } from "./pinata";
import {
  mockPinata,
  mockReceive,
  rawCid,
  resetMockStore,
  signMockToken,
  verifyMockToken,
  mockFileByCid,
  mockStore,
} from "./pinata-mock";
import { completeUpload, createUpload, UPLOAD_URL_TTL_SECONDS } from "./uploads";

const ORIGIN = "http://localhost:3000";
const NOW = 1_800_000_000;

async function addUser(db: Db, id: string) {
  await db.run("INSERT INTO users (id, auth_provider) VALUES (?, 'github')", id);
}

/** Play the browser's part against the mock: POST the file to the signed URL. */
async function browserUpload(url: string, file: Blob): Promise<PinataFile> {
  const token = new URL(url).searchParams.get("t")!;
  const claims = await verifyMockToken(token, NOW);
  if (!claims) throw new Error("bad token");
  return mockReceive(claims, file);
}

const audio = (bytes = 1000) => new Blob([new Uint8Array(bytes).fill(7)], { type: "audio/webm" });

async function status(err: Promise<unknown>): Promise<number> {
  try {
    await err;
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
  throw new Error("expected an error");
}

describe("storage uploads (Pinata mock)", () => {
  let db: Db;
  let pinata: PinataClient;
  beforeEach(async () => {
    resetMockStore();
    db = memoryDb();
    pinata = mockPinata(ORIGIN);
    await addUser(db, "alice");
    await addUser(db, "bob");
  });

  it("signs, uploads straight to the store, completes with what the store reports", async () => {
    const ticket = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 1000 }, NOW);
    expect(ticket.url.startsWith(`${ORIGIN}/api/storage/mock/upload?t=`)).toBe(true);
    expect(ticket.fields).toEqual({ network: "public" });
    expect(ticket.expiresAt).toBe(NOW + UPLOAD_URL_TTL_SECONDS);

    const file = await browserUpload(ticket.url, audio());
    const result = await completeUpload(db, pinata, "alice", ticket.uploadId, file.id, NOW + 5);

    expect(result).toEqual({ cid: file.cid, url: `${ORIGIN}/api/storage/mock/ipfs/${file.cid}`, size: 1000 });
    expect(mockFileByCid(file.cid)?.size).toBe(1000);
    expect(
      await db.first("SELECT user_id, status, file_id, cid, size FROM uploads WHERE id = ?", ticket.uploadId)
    ).toEqual({ user_id: "alice", status: "complete", file_id: file.id, cid: file.cid, size: 1000 });
  });

  it("is idempotent for the same file", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const f = await browserUpload(t.url, audio(10));
    const a = await completeUpload(db, pinata, "alice", t.uploadId, f.id, NOW);
    const b = await completeUpload(db, pinata, "alice", t.uploadId, f.id, NOW);
    expect(b).toEqual(a);
  });

  it("will not let another user complete (or probe) someone's upload", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const f = await browserUpload(t.url, audio(10));
    expect(await status(completeUpload(db, pinata, "bob", t.uploadId, f.id, NOW))).toBe(404);
  });

  it("rejects a file that was uploaded with a different upload's URL", async () => {
    const mine = await createUpload(db, pinata, "bob", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const theirs = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const theirFile = await browserUpload(theirs.url, audio(10));
    expect(await status(completeUpload(db, pinata, "bob", mine.uploadId, theirFile.id, NOW))).toBe(403);
  });

  it("rejects a second claim to an already completed upload with another file", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const f = await browserUpload(t.url, audio(10));
    await completeUpload(db, pinata, "alice", t.uploadId, f.id, NOW);
    expect(await status(completeUpload(db, pinata, "alice", t.uploadId, "other-file", NOW))).toBe(409);
  });

  it("re-checks the type Pinata reports", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const f = await browserUpload(t.url, audio(10));
    const lying: PinataClient = { ...pinata, getFile: async () => ({ ...f, mime_type: "text/html" }) };
    expect(await status(completeUpload(db, lying, "alice", t.uploadId, f.id, NOW))).toBe(400);
  });

  it("re-checks the size Pinata reports", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const f = await browserUpload(t.url, audio(10));
    const big: PinataClient = { ...pinata, getFile: async () => ({ ...f, size: UPLOAD_KINDS.audio.maxBytes + 1 }) };
    expect(await status(completeUpload(db, big, "alice", t.uploadId, f.id, NOW))).toBe(400);
    const empty: PinataClient = { ...pinata, getFile: async () => ({ ...f, size: 0 }) };
    expect(await status(completeUpload(db, empty, "alice", t.uploadId, f.id, NOW))).toBe(400);
  });

  it("falls back to the file name when Pinata drops the keyvalues", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const f = await browserUpload(t.url, audio(10));
    const renamed: PinataClient = { ...pinata, getFile: async () => ({ ...f, keyvalues: null, name: "other" }) };
    expect(await status(completeUpload(db, renamed, "alice", t.uploadId, f.id, NOW))).toBe(403);
    const named: PinataClient = { ...pinata, getFile: async () => ({ ...f, keyvalues: null }) };
    await expect(completeUpload(db, named, "alice", t.uploadId, f.id, NOW)).resolves.toMatchObject({ cid: f.cid });
  });

  it("stores the same bytes once in the mock", async () => {
    const t1 = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const t2 = await createUpload(db, pinata, "bob", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    const a = await browserUpload(t1.url, audio(10));
    const b = await browserUpload(t2.url, audio(10));
    expect(b.cid).toBe(a.cid);
    expect(b.id).not.toBe(a.id);
    expect(mockStore().totalBytes).toBe(10);
  });

  it("rejects unknown files and late completions", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "audio", mimeType: "audio/webm", size: 10 }, NOW);
    expect(await status(completeUpload(db, pinata, "alice", t.uploadId, "nope", NOW))).toBe(400);
    expect(await status(completeUpload(db, pinata, "alice", t.uploadId, "nope", NOW + 3600))).toBe(410);
  });

  it("signed URL enforces type and size, and expires", async () => {
    const t = await createUpload(db, pinata, "alice", { kind: "image", mimeType: "image/png", size: 10 }, NOW);
    await expect(browserUpload(t.url, audio(10))).rejects.toThrow(/type/);
    const tooBig = new Blob([new Uint8Array(UPLOAD_KINDS.image.maxBytes + 1)], { type: "image/png" });
    await expect(browserUpload(t.url, tooBig)).rejects.toThrow(/too large/);
    const token = new URL(t.url).searchParams.get("t")!;
    expect(await verifyMockToken(token, NOW + UPLOAD_URL_TTL_SECONDS + 1)).toBeNull();
  });

  it("refuses a tampered token", async () => {
    const token = await signMockToken({ u: "x", exp: NOW + 60, max: 10, m: ["audio/webm"] });
    const [, mac] = token.split(".");
    const forged = btoa(JSON.stringify({ u: "x", exp: NOW + 60, max: 1e12, m: ["text/html"] })).replace(/=+$/, "");
    expect(await verifyMockToken(`${forged}.${mac}`, NOW)).toBeNull();
    expect(await verifyMockToken(token, NOW)).not.toBeNull();
  });

  it("makes real CIDv1 (raw, sha2-256) ids", async () => {
    expect(await rawCid(new TextEncoder().encode("hello world"))).toBe(
      "bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e"
    );
  });
});

describe("createUploadSchema", () => {
  it("accepts allowed type and size, with codec parameters", () => {
    expect(createUploadSchema.safeParse({ kind: "audio", mimeType: "audio/webm;codecs=opus", size: 5 }).success).toBe(
      true
    );
  });
  it("rejects wrong type for the kind, empty and oversize files", () => {
    expect(createUploadSchema.safeParse({ kind: "audio", mimeType: "text/html", size: 5 }).success).toBe(false);
    expect(createUploadSchema.safeParse({ kind: "image", mimeType: "image/svg+xml", size: 5 }).success).toBe(false);
    expect(createUploadSchema.safeParse({ kind: "audio", mimeType: "audio/webm", size: 0 }).success).toBe(false);
    expect(
      createUploadSchema.safeParse({ kind: "metadata", mimeType: "application/json", size: 300 * 1024 }).success
    ).toBe(false);
  });
});

describe("livePinata", () => {
  it("signs with the documented v3 body and reads files by id", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith("/v3/files/sign")) return Response.json({ data: "https://uploads.pinata.cloud/signed" });
      if (String(url).endsWith("/missing")) return new Response("{}", { status: 404 });
      return Response.json({
        data: { id: "f1", cid: "bafy", size: 3, mime_type: "audio/webm", name: "cm-u1", keyvalues: { upload: "u1" } },
      });
    }) as unknown as typeof fetch;

    const client = livePinata("jwt-123", "https://gw.example/", fetchStub);
    const signed = await client.signUpload({
      uploadId: "u1",
      maxBytes: 100,
      mimeTypes: ["audio/webm"],
      expiresIn: 300,
      now: NOW,
    });
    expect(signed).toEqual({ url: "https://uploads.pinata.cloud/signed", fields: { network: "public" } });
    expect(calls[0].url).toBe("https://uploads.pinata.cloud/v3/files/sign");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer jwt-123");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      network: "public",
      date: NOW,
      expires: 300,
      max_file_size: 100,
      allow_mime_types: ["audio/webm"],
      filename: "cm-u1",
      keyvalues: { upload: "u1" },
    });

    expect((await client.getFile("f1"))?.keyvalues).toEqual({ upload: "u1" });
    expect(calls[1].url).toBe("https://api.pinata.cloud/v3/files/public/f1");
    expect(await client.getFile("missing")).toBeNull();
    expect(client.gatewayUrl("bafy")).toBe("https://gw.example/ipfs/bafy");
  });

  it("maps Pinata failures to 502 without leaking the body", async () => {
    const fetchStub = (async () => new Response("secret detail", { status: 500 })) as unknown as typeof fetch;
    const client = livePinata("jwt", undefined, fetchStub);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      client.signUpload({ uploadId: "u", maxBytes: 1, mimeTypes: [], expiresIn: 1, now: NOW })
    ).rejects.toMatchObject({ status: 502, message: "Upload service unavailable" });
  });
});
