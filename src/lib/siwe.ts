import { SiweMessage, generateNonce } from "siwe";
import type { Db } from "./db";

/** Nonce lifetime. Long enough to read and sign in a wallet, short enough to limit replays. */
export const SIWE_NONCE_TTL_SECONDS = 5 * 60;

/** Chains a SIWE message may name: Base Sepolia (testnet, the target) and Base. */
export const SIWE_CHAIN_IDS = [84532, 8453] as const;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Create a nonce, store it with its expiry, and drop expired ones. */
export async function issueSiweNonce(db: Db): Promise<string> {
  const nonce = generateNonce();
  const now = nowSeconds();
  await db.batch([
    { sql: "DELETE FROM siwe_nonces WHERE expires_at < ?", params: [now] },
    {
      sql: "INSERT INTO siwe_nonces (nonce, expires_at) VALUES (?, ?)",
      params: [nonce, now + SIWE_NONCE_TTL_SECONDS],
    },
  ]);
  return nonce;
}

/** Delete the nonce if it exists and has not expired. True only for the first caller. */
async function consumeSiweNonce(db: Db, nonce: string): Promise<boolean> {
  const { changes } = await db.run(
    "DELETE FROM siwe_nonces WHERE nonce = ? AND expires_at >= ?",
    nonce,
    nowSeconds()
  );
  return changes === 1;
}

/**
 * The host SIWE messages must name. From AUTH_URL / NEXTAUTH_URL when set (production),
 * else from the request URL (local dev). Never from a client-supplied value.
 */
export function expectedSiweDomain(requestUrl: string): string {
  const configured = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
  return new URL(configured || requestUrl).host;
}

export interface SiweProof {
  /** The EIP-4361 message text exactly as signed. */
  message: string;
  signature: string;
}

/**
 * Verify a SIWE proof: signature, domain, allowed chain, expiry fields, and a server-issued
 * nonce that is consumed on success (single use). Returns the lowercase address, or null.
 */
export async function verifySiweProof(
  db: Db,
  proof: SiweProof,
  expectedDomain: string
): Promise<string | null> {
  let siwe: SiweMessage;
  try {
    siwe = new SiweMessage(proof.message);
  } catch {
    return null;
  }
  if (!(SIWE_CHAIN_IDS as readonly number[]).includes(siwe.chainId)) return null;

  try {
    const result = await siwe.verify(
      {
        signature: proof.signature,
        domain: expectedDomain,
        nonce: siwe.nonce,
        time: new Date().toISOString(),
      },
      { suppressExceptions: true }
    );
    if (!result.success) return null;
  } catch {
    return null;
  }

  // Signature is valid for this domain; now the nonce must be ours and unused.
  if (!(await consumeSiweNonce(db, siwe.nonce))) return null;
  return siwe.address.toLowerCase();
}
