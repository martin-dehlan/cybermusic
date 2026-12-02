import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SiweMessage } from "siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import { SIWE_STATEMENTS, authSecret, expectedSiweDomain, issueSiweNonce, verifySiweProof, type SiwePurpose } from "./siwe";

const DOMAIN = "cybermusic.example.workers.dev";
const SITE = new URL(`https://${DOMAIN}`);
// Throwaway keys generated per run; nothing secret is stored in the repo.
const account = privateKeyToAccount(generatePrivateKey());
const noContractWallets = vi.fn(async () => false);

type Over = Partial<{ domain: string; chainId: number; expirationTime: string; notBefore: string; purpose: SiwePurpose; nonce: string; uri: string; scheme: string }>;

async function message(over: Over = {}) {
  return new SiweMessage({
    domain: over.domain ?? DOMAIN,
    address: account.address,
    statement: SIWE_STATEMENTS[over.purpose ?? "sign-in"],
    uri: over.uri ?? `https://${over.domain ?? DOMAIN}`,
    scheme: over.scheme,
    version: "1",
    chainId: over.chainId ?? 84532,
    nonce: over.nonce ?? (await issueSiweNonce()),
    issuedAt: new Date().toISOString(),
    expirationTime: over.expirationTime,
    notBefore: over.notBefore,
  }).prepareMessage();
}

async function signedProof(over: Over = {}) {
  const msg = await message(over);
  return { message: msg, signature: await account.signMessage({ message: msg }) };
}

const verify = (db: Db, proof: { message: string; signature: string }, purpose: SiwePurpose = "sign-in") =>
  verifySiweProof(db, proof, SITE, purpose, noContractWallets);

describe("issueSiweNonce", () => {
  it("is alphanumeric (EIP-4361) and fresh each time", async () => {
    const [a, b] = [await issueSiweNonce(), await issueSiweNonce()];
    expect(a).toMatch(/^[0-9a-f]{104}$/);
    expect(a).not.toBe(b);
  });
});

describe("verifySiweProof", () => {
  let db: Db;
  beforeEach(() => {
    db = memoryDb();
    noContractWallets.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("accepts a valid EOA proof and returns the lowercase address, without an RPC call", async () => {
    expect(await verify(db, await signedProof())).toBe(account.address.toLowerCase());
    expect(noContractWallets).not.toHaveBeenCalled();
  });

  it("rejects a replay: the nonce is single use", async () => {
    const proof = await signedProof();
    expect(await verify(db, proof)).not.toBeNull();
    expect(await verify(db, proof)).toBeNull();
  });

  it("lets only one of two concurrent uses of the same proof through", async () => {
    const proof = await signedProof();
    const results = await Promise.all([verify(db, proof), verify(db, proof), verify(db, proof)]);
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });

  it("rejects a nonce the server never issued (bad HMAC)", async () => {
    const real = await issueSiweNonce();
    const forged = real.slice(0, 40) + "0".repeat(64);
    expect(await verify(db, await signedProof({ nonce: forged }))).toBeNull();
    expect(await verify(db, await signedProof({ nonce: "abcdefgh12345678" }))).toBeNull();
  });

  it("rejects an expired nonce", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const proof = await signedProof();
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    expect(await verify(db, proof)).toBeNull();
  });

  it("writes nothing for an anonymous nonce request", async () => {
    await issueSiweNonce();
    expect(await db.all("SELECT * FROM siwe_used_nonces")).toHaveLength(0);
  });

  it("rejects a message signed for another domain (phishing relay) without burning the nonce", async () => {
    const nonce = await issueSiweNonce();
    expect(await verify(db, await signedProof({ nonce, domain: "evil.example" }))).toBeNull();
    expect(await verify(db, await signedProof({ nonce }))).not.toBeNull();
  });

  it("binds a proof to its purpose: a sign-in proof cannot link a wallet, and back", async () => {
    expect(await verify(db, await signedProof({ purpose: "sign-in" }), "link-wallet")).toBeNull();
    expect(await verify(db, await signedProof({ purpose: "link-wallet" }), "sign-in")).toBeNull();
    expect(await verify(db, await signedProof({ purpose: "link-wallet" }), "link-wallet")).not.toBeNull();
  });

  it("rejects a chain other than Base / Base Sepolia", async () => {
    expect(await verify(db, await signedProof({ chainId: 1 }))).toBeNull();
  });

  it("rejects a tampered message", async () => {
    const proof = await signedProof();
    const tampered = { ...proof, message: proof.message.replace("Issued At", "Expiration Time: 2099-01-01T00:00:00.000Z\nIssued At") };
    expect(await verify(db, tampered)).toBeNull();
  });

  it("rejects a plain signature from another key without any RPC call", async () => {
    const proof = await signedProof();
    const other = privateKeyToAccount(generatePrivateKey());
    const forged = { ...proof, signature: await other.signMessage({ message: proof.message }) };
    expect(await verify(db, forged)).toBeNull();
    expect(noContractWallets).not.toHaveBeenCalled();
  });

  it("asks the contract-wallet check only for non-ECDSA signatures, and rejects when it says no", async () => {
    const proof = { message: await message(), signature: "0x" + "ab".repeat(300) };
    expect(await verify(db, proof)).toBeNull();
    expect(noContractWallets).toHaveBeenCalledOnce();
  });

  it("rejects a message that is not valid yet (notBefore in the future)", async () => {
    const proof = await signedProof({ notBefore: new Date(Date.now() + 60_000).toISOString() });
    expect(await verify(db, proof)).toBeNull();
  });

  it("rejects a uri on another origin", async () => {
    expect(await verify(db, await signedProof({ uri: "https://evil.example/login" }))).toBeNull();
  });

  it("rejects a scheme that differs from the site's", async () => {
    expect(await verify(db, await signedProof({ scheme: "http" }))).toBeNull();
  });

  it("accepts a contract-wallet signature when the EIP-1271/6492 check passes", async () => {
    const proof = { message: await message(), signature: "0x" + "12".repeat(200) };
    const contractOk = vi.fn(async () => true);
    expect(await verifySiweProof(db, proof, SITE, "sign-in", contractOk)).toBe(account.address.toLowerCase());
    expect(contractOk).toHaveBeenCalledWith(expect.objectContaining({ chainId: 84532 }));
  });

  it("rejects an expired message", async () => {
    const proof = await signedProof({ expirationTime: new Date(Date.now() - 1000).toISOString() });
    expect(await verify(db, proof)).toBeNull();
  });

  it("rejects garbage", async () => {
    expect(await verify(db, { message: "not siwe", signature: "0x00" })).toBeNull();
    expect(await verify(db, { message: await message(), signature: "not-hex" })).toBeNull();
  });
});

describe("expectedSiweDomain", () => {
  const saved = { ...process.env };
  const env = process.env as Record<string, string | undefined>;
  afterEach(() => {
    for (const k of ["NEXTAUTH_URL", "NEXTAUTH_SECRET", "NODE_ENV"]) {
      if (saved[k] === undefined) delete env[k];
      else env[k] = saved[k];
    }
  });

  it("uses the configured URL, never the request (x-forwarded-host can be forged)", () => {
    env.NEXTAUTH_URL = "https://cybermusic.example.workers.dev";
    expect(expectedSiweDomain("http://attacker.example/api/auth/callback/siwe")).toBe("cybermusic.example.workers.dev");
  });

  it("fails closed in production without a configured URL (an empty value counts as unset)", () => {
    env.NEXTAUTH_URL = "";
    env.NODE_ENV = "production";
    expect(() => expectedSiweDomain("http://evil.example/")).toThrow(/must be set in production/);
  });

  it("falls back to the request host in local dev", () => {
    delete env.NEXTAUTH_URL;
    env.NODE_ENV = "development";
    expect(expectedSiweDomain("http://localhost:3000/api/auth/siwe")).toBe("localhost:3000");
  });

  it("has no secret fallback outside development and tests", () => {
    delete env.NEXTAUTH_SECRET;
    env.NODE_ENV = "production";
    expect(() => authSecret()).toThrow(/NEXTAUTH_SECRET is not set/);
    env.NODE_ENV = "test";
    expect(authSecret()).toBe("dev-only-siwe-secret");
  });
});
