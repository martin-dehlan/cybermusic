import type { PinataClient, PinataFile } from "./pinata";

/**
 * In-memory stand-in for Pinata, for dev and e2e until the real key exists (never in
 * production, see mockAllowed()). It speaks the same protocol as the live API: the API signs
 * a URL, the browser POSTs multipart `file` + `network` to it, the response is
 * `{ data: { id, cid, size, mime_type, name } }`, and getFile() returns the keyvalues bound
 * at signing. Signed URLs point at /api/storage/mock/upload and carry an HMAC token.
 *
 * Unlike live Pinata, these mock routes carry file bytes through the app server. That is
 * fine in dev; it is why the mock is off in production.
 */

export const MOCK_UPLOAD_PATH = "/api/storage/mock/upload";
export const MOCK_GATEWAY_PATH = "/api/storage/mock/ipfs";
const MOCK_MAX_TOTAL_BYTES = 200 * 1024 * 1024;

interface StoredFile extends PinataFile {
  bytes: Uint8Array;
  createdAt: number;
}

interface MockStore {
  files: Map<string, StoredFile>;
  byCid: Map<string, string>;
  totalBytes: number;
}

// globalThis: Next dev may load route modules more than once; all of them must share one store.
const g = globalThis as typeof globalThis & { __cybermusicPinataMock?: MockStore };
export function mockStore(): MockStore {
  g.__cybermusicPinataMock ??= { files: new Map(), byCid: new Map(), totalBytes: 0 };
  return g.__cybermusicPinataMock;
}

export function resetMockStore(): void {
  delete g.__cybermusicPinataMock;
}

// ---------- token (what makes a mock URL "signed") ----------

export interface MockToken {
  u: string; // upload id
  exp: number; // unix seconds
  max: number; // max bytes
  m: string[]; // allowed mime types
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function mockSecret(): string {
  return `pinata-mock:v1:${process.env.NEXTAUTH_SECRET ?? "dev-only-pinata-mock"}`;
}

async function hmac(data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(mockSecret()), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

export async function signMockToken(t: MockToken): Promise<string> {
  const payload = b64url(enc.encode(JSON.stringify(t)));
  return `${payload}.${b64url(await hmac(payload))}`;
}

/** The token's claims if the MAC is valid and it has not expired, else null. */
export async function verifyMockToken(token: string, now = Math.floor(Date.now() / 1000)): Promise<MockToken | null> {
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = b64url(await hmac(payload));
  if (expected.length !== mac.length) return null;
  let diff = 0;
  for (let i = 0; i < mac.length; i++) diff |= mac.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const t = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as MockToken;
    return t.exp > now ? t : null;
  } catch {
    return null;
  }
}

// ---------- CID (real CIDv1, raw codec, sha2-256, base32) ----------

const B32 = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export async function rawCid(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return "b" + base32(Uint8Array.from([0x01, 0x55, 0x12, 0x20, ...digest]));
}

// ---------- the mock "upload endpoint" ----------

/** Store a file as Pinata would after a signed upload. Throws a message string on rejection. */
export async function mockReceive(claims: MockToken, file: Blob): Promise<PinataFile> {
  const mime = (file.type || "").split(";")[0].trim().toLowerCase();
  if (!claims.m.includes(mime)) throw new MockUploadError(400, "File type not allowed");
  if (file.size === 0) throw new MockUploadError(400, "File is empty");
  if (file.size > claims.max) throw new MockUploadError(413, "File too large");

  const store = mockStore();
  if (store.totalBytes + file.size > MOCK_MAX_TOTAL_BYTES) throw new MockUploadError(507, "Mock storage full");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const cid = await rawCid(bytes);
  const id = crypto.randomUUID();
  // Same bytes again: a new file record (as Pinata does), but keep one copy of the bytes.
  const existing = mockFileByCid(cid);
  const stored: StoredFile = {
    id,
    cid,
    size: bytes.byteLength,
    mime_type: mime,
    name: `cm-${claims.u}`,
    keyvalues: { upload: claims.u },
    bytes: existing?.bytes ?? bytes,
    createdAt: Date.now(),
  };
  store.files.set(id, stored);
  if (!existing) {
    store.byCid.set(cid, id);
    store.totalBytes += bytes.byteLength;
  }
  return publicView(stored);
}

export class MockUploadError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function mockFileByCid(cid: string): StoredFile | null {
  const store = mockStore();
  const id = store.byCid.get(cid);
  return id ? (store.files.get(id) ?? null) : null;
}

function publicView(f: StoredFile): PinataFile {
  return { id: f.id, cid: f.cid, size: f.size, mime_type: f.mime_type, name: f.name, keyvalues: { ...f.keyvalues } };
}

export function mockPinata(origin: string): PinataClient {
  const base = origin.replace(/\/+$/, "");
  return {
    mode: "mock",
    async signUpload({ uploadId, maxBytes, mimeTypes, expiresIn, now }) {
      const token = await signMockToken({ u: uploadId, exp: now + expiresIn, max: maxBytes, m: [...mimeTypes] });
      return { url: `${base}${MOCK_UPLOAD_PATH}?t=${encodeURIComponent(token)}`, fields: { network: "public" } };
    },
    async getFile(fileId) {
      const f = mockStore().files.get(fileId);
      return f ? publicView(f) : null;
    },
    async deleteFile(fileId) {
      mockForget(fileId);
    },
    gatewayUrl: (cid) => `${base}${MOCK_GATEWAY_PATH}/${cid}`,
  };
}

/** Remove a file record; drop the bytes once no record with that CID is left. */
export function mockForget(fileId: string): void {
  const store = mockStore();
  const f = store.files.get(fileId);
  if (!f) return;
  store.files.delete(fileId);
  if (store.byCid.get(f.cid) !== fileId) return;
  const other = [...store.files.values()].find((x) => x.cid === f.cid);
  if (other) store.byCid.set(f.cid, other.id);
  else {
    store.byCid.delete(f.cid);
    store.totalBytes -= f.size;
  }
}
