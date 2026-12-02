import { SiweMessage } from "siwe";
import { createPublicClient, http, verifyMessage, type Hex } from "viem";
import { base, baseSepolia } from "viem/chains";
import type { Db } from "@/lib/db";
import { SIWE_CHAIN_IDS, SIWE_STATEMENTS, type SiwePurpose } from "./siwe-shared";

export { SIWE_CHAIN_IDS, SIWE_STATEMENTS, type SiwePurpose };

/** Nonce lifetime. Long enough to read and sign in a wallet, short enough to limit replays. */
export const SIWE_NONCE_TTL_SECONDS = 5 * 60;

const SIWE_CHAINS = { [baseSepolia.id]: baseSepolia, [base.id]: base } as const;

const nowSeconds = () => Math.floor(Date.now() / 1000);
const isProd = () => process.env.NODE_ENV === "production";

/** Same secret and env name as Auth.js in auth.ts. A dev fallback only in development and tests. */
export function authSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET;
  if (secret) return secret;
  const env = process.env.NODE_ENV;
  if (env === "development" || env === "test") return "dev-only-siwe-secret";
  throw new Error("[siwe] NEXTAUTH_SECRET is not set");
}

// Domain separation: this HMAC is for SIWE nonces only (Auth.js derives its keys with HKDF).
const NONCE_MAC_LABEL = "siwe-nonce:v1:";

const toHex = (bytes: ArrayBuffer | Uint8Array) =>
  Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");

async function hmacHex(data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(authSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}

/** Constant-time compare of two hex strings. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Nonce = 32 hex random + 8 hex expiry (unix seconds) + 64 hex HMAC. Alphanumeric, as EIP-4361 requires.
const NONCE_RE = /^([0-9a-f]{32})([0-9a-f]{8})([0-9a-f]{64})$/;

/** Issue a nonce without touching the database: anonymous requests cost no D1 write. */
export async function issueSiweNonce(): Promise<string> {
  const rand = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const exp = (nowSeconds() + SIWE_NONCE_TTL_SECONDS).toString(16).padStart(8, "0");
  return rand + exp + (await hmacHex(NONCE_MAC_LABEL + rand + exp));
}

/** Expiry (unix seconds) of a nonce this server issued and that has not expired, else null. */
async function checkNonce(nonce: string): Promise<number | null> {
  const m = NONCE_RE.exec(nonce);
  if (!m) return null;
  const [, rand, expHex, mac] = m;
  if (!sameHex(mac, await hmacHex(NONCE_MAC_LABEL + rand + expHex))) return null;
  const exp = parseInt(expHex, 16);
  return exp >= nowSeconds() ? exp : null;
}

/** Record a nonce as used. True only for the first use (primary key). */
async function consumeNonce(db: Db, nonce: string, expiresAt: number): Promise<boolean> {
  try {
    await db.batch([
      { sql: "DELETE FROM siwe_used_nonces WHERE expires_at < ?", params: [nowSeconds()] },
      { sql: "INSERT INTO siwe_used_nonces (nonce, expires_at) VALUES (?, ?)", params: [nonce, expiresAt] },
    ]);
    return true;
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
}

/** SQLite / D1 unique-constraint error. */
export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(err.message);
}

/**
 * The site SIWE messages must name, from NEXTAUTH_URL. Fails closed in production, because the
 * request URL can be shaped by the client (Auth.js builds it from x-forwarded-host under
 * trust-host). Local dev falls back to the request URL.
 */
export function expectedSiweSite(requestUrl: string): URL {
  const configured = process.env.NEXTAUTH_URL;
  if (configured) return new URL(configured);
  if (isProd()) throw new Error("[siwe] NEXTAUTH_URL must be set in production");
  return new URL(requestUrl);
}

/** Host part of expectedSiweSite (what the message's domain line must say). */
export function expectedSiweDomain(requestUrl: string): string {
  return expectedSiweSite(requestUrl).host;
}

export interface SiweProof {
  /** The EIP-4361 message text exactly as signed. */
  message: string;
  signature: string;
}

/** Signature check for contract wallets (EIP-1271, undeployed ERC-6492) via an RPC call. */
export type ContractSignatureVerifier = (args: {
  chainId: number;
  address: Hex;
  message: string;
  signature: Hex;
}) => Promise<boolean>;

const rpcVerifier: ContractSignatureVerifier = async ({ chainId, address, message, signature }) => {
  const chain = SIWE_CHAINS[chainId as keyof typeof SIWE_CHAINS];
  if (!chain) return false;
  // Own RPC when configured (public endpoints rate-limit shared IPs); short timeout, no retries,
  // so a junk signature cannot hold the request for long.
  const rpcUrl = chainId === baseSepolia.id ? process.env.BASE_SEPOLIA_RPC_URL : process.env.BASE_RPC_URL;
  const client = createPublicClient({ chain, transport: http(rpcUrl || undefined, { timeout: 3_000, retryCount: 0 }) });
  return client.verifyMessage({ address, message, signature });
};

/** A plain 65-byte ECDSA signature: an EOA. Only other shapes can be contract-wallet signatures. */
const PLAIN_ECDSA = /^0x[0-9a-fA-F]{130}$/;
/** ERC-6492 wrapper suffix (signature of a not-yet-deployed smart wallet). */
const ERC6492_SUFFIX = "6492649264926492649264926492649264926492649264926492649264926492";

function mayBeContractSignature(signature: string): boolean {
  return !PLAIN_ECDSA.test(signature) || signature.toLowerCase().endsWith(ERC6492_SUFFIX);
}

/**
 * Verify a SIWE proof for one purpose: message fields (domain, chain, statement, time window),
 * a nonce this server issued, the signature (EOA locally; contract wallets via RPC), and
 * finally single use. Returns the lowercase address, or null.
 */
export async function verifySiweProof(
  db: Db,
  proof: SiweProof,
  expectedSite: URL,
  purpose: SiwePurpose,
  verifyContractSignature: ContractSignatureVerifier = rpcVerifier
): Promise<string | null> {
  let siwe: SiweMessage;
  try {
    siwe = new SiweMessage(proof.message);
  } catch {
    return null;
  }

  const now = Date.now();
  if (siwe.domain !== expectedSite.host) return null;
  if (siwe.scheme && `${siwe.scheme}:` !== expectedSite.protocol) return null;
  try {
    if (new URL(siwe.uri).origin !== expectedSite.origin) return null;
  } catch {
    return null;
  }
  if (!(SIWE_CHAIN_IDS as readonly number[]).includes(siwe.chainId)) return null;
  if (siwe.statement !== SIWE_STATEMENTS[purpose]) return null;
  if (siwe.expirationTime && Date.parse(siwe.expirationTime) <= now) return null;
  if (siwe.notBefore && Date.parse(siwe.notBefore) > now) return null;

  const nonceExpiry = await checkNonce(siwe.nonce);
  if (nonceExpiry === null) return null;

  if (!/^0x[0-9a-fA-F]+$/.test(proof.signature)) return null;
  const address = siwe.address as Hex;
  const signature = proof.signature as Hex;
  let valid = false;
  try {
    valid = await verifyMessage({ address, message: proof.message, signature });
  } catch {
    valid = false;
  }
  if (!valid && mayBeContractSignature(signature)) {
    try {
      valid = await verifyContractSignature({ chainId: siwe.chainId, address, message: proof.message, signature });
    } catch (err) {
      console.warn("[siwe] contract signature check failed", err);
      valid = false;
    }
  }
  if (!valid) return null;

  // Signature is valid for this domain and purpose; the nonce may be used only once.
  if (!(await consumeNonce(db, siwe.nonce, nonceExpiry))) return null;
  return siwe.address.toLowerCase();
}
