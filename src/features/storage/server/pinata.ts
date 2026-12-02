import { HttpError } from "@/lib/api-error";
import { mockPinata } from "./pinata-mock";
import { playbackGateways } from "../gateway";

/** A file as Pinata's v3 Files API describes it (only the fields we use). */
export interface PinataFile {
  id: string;
  cid: string;
  size: number;
  mime_type: string;
  name: string;
  keyvalues: Record<string, string> | null;
}

export interface SignUploadOptions {
  /** Bound into the URL as keyvalue `upload` and as the file name, so the server can match the file later. */
  uploadId: string;
  maxBytes: number;
  mimeTypes: readonly string[];
  /** Seconds the URL stays valid. */
  expiresIn: number;
  /** Unix seconds, the signing time. */
  now: number;
}

/** The parts of Pinata the storage feature needs. Live API or an in-memory mock. */
export interface PinataClient {
  readonly mode: "live" | "mock";
  /** A short-lived URL the browser POSTs the file to. File bytes never pass through us. */
  signUpload(opts: SignUploadOptions): Promise<{ url: string; fields: Record<string, string> }>;
  /** Look a file up by its Pinata id; null when it does not exist. */
  getFile(fileId: string): Promise<PinataFile | null>;
  /** Unpin a file by its Pinata id. A file that is already gone counts as done. */
  deleteFile(fileId: string): Promise<void>;
  /** Public gateway URL for a CID. */
  gatewayUrl(cid: string): string;
}

const SIGN_URL = "https://uploads.pinata.cloud/v3/files/sign";
const FILES_URL = "https://api.pinata.cloud/v3/files/public";
const DEFAULT_GATEWAY = "https://gateway.pinata.cloud";

/** Upload file name for an upload id (also used to match the file when keyvalues are missing). */
export const uploadFileName = (uploadId: string) => `cm-${uploadId}`;

export function livePinata(jwt: string, gateway = DEFAULT_GATEWAY, fetchImpl: typeof fetch = fetch): PinataClient {
  const auth = { Authorization: `Bearer ${jwt}` };
  return {
    mode: "live",
    async signUpload({ uploadId, maxBytes, mimeTypes, expiresIn, now }) {
      const res = await fetchImpl(SIGN_URL, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({
          network: "public",
          date: now,
          expires: expiresIn,
          max_file_size: maxBytes,
          allow_mime_types: mimeTypes,
          filename: uploadFileName(uploadId),
          keyvalues: { upload: uploadId },
        }),
      });
      if (!res.ok) {
        console.error("[storage] Pinata sign failed:", res.status);
        throw new HttpError(502, "Upload service unavailable");
      }
      const body = (await res.json()) as { data?: unknown };
      if (typeof body.data !== "string") throw new HttpError(502, "Upload service unavailable");
      return { url: body.data, fields: { network: "public" } };
    },
    async getFile(fileId) {
      const res = await fetchImpl(`${FILES_URL}/${encodeURIComponent(fileId)}`, { headers: auth });
      if (res.status === 404) return null;
      if (!res.ok) {
        console.error("[storage] Pinata file lookup failed:", res.status);
        throw new HttpError(502, "Upload service unavailable");
      }
      const body = (await res.json()) as { data?: PinataFile | null };
      return body.data ?? null;
    },
    async deleteFile(fileId) {
      const res = await fetchImpl(`${FILES_URL}/${encodeURIComponent(fileId)}`, { method: "DELETE", headers: auth });
      if (res.ok || res.status === 404) return;
      console.error("[storage] Pinata delete failed:", res.status);
      throw new HttpError(502, "Upload service unavailable");
    },
    gatewayUrl: (cid) => `${gateway.replace(/\/+$/, "")}/ipfs/${cid}`,
  };
}

/** getPinata() for clean-up paths: null instead of throwing when storage is not configured. */
export function getPinataOrNull(origin: string): PinataClient | null {
  try {
    return getPinata(origin);
  } catch {
    return null;
  }
}

/**
 * Live Pinata when PINATA_JWT is set. Without it, outside production, an in-memory mock
 * (see pinata-mock.ts) so uploads work in dev and e2e before a Pinata account exists.
 * In production without a key: 503.
 */
export function getPinata(origin: string): PinataClient {
  const jwt = process.env.PINATA_JWT;
  if (jwt) return livePinata(jwt, playbackGateways()[0]);
  if (mockAllowed()) return mockPinata(origin);
  throw new HttpError(503, "IPFS not configured");
}

/** The mock never runs in production, and never when a real key is configured. */
export function mockAllowed(): boolean {
  return !process.env.PINATA_JWT && process.env.NODE_ENV !== "production";
}
