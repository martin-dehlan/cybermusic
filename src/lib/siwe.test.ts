import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SiweMessage } from "siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { BatchStatement, Db } from "./db";
import { expectedSiweDomain, issueSiweNonce, verifySiweProof } from "./siwe";

/** In-memory Db with the nonce table, same contract as the real adapters. */
function memoryDb(): Db {
  const sqlite = new Database(":memory:");
  sqlite.exec(fs.readFileSync(path.join(process.cwd(), "db/migrations/006_siwe_nonces.sql"), "utf-8"));
  return {
    async first<T>(sql: string, ...p: unknown[]) {
      return sqlite.prepare(sql).get(...p) as T | undefined;
    },
    async all<T>(sql: string, ...p: unknown[]) {
      return sqlite.prepare(sql).all(...p) as T[];
    },
    async run(sql, ...p) {
      const r = sqlite.prepare(sql).run(...p);
      return { lastInsertId: Number(r.lastInsertRowid), changes: r.changes };
    },
    async batch(stmts: BatchStatement[]) {
      return stmts.map((s) => {
        const r = sqlite.prepare(s.sql).run(...(s.params ?? []));
        return { lastInsertId: Number(r.lastInsertRowid), changes: r.changes };
      });
    },
  };
}

const DOMAIN = "cybermusic.example.workers.dev";
// Throwaway key generated per run; nothing secret is stored in the repo.
const account = privateKeyToAccount(generatePrivateKey());

async function signedProof(nonce: string, over: Partial<{ domain: string; chainId: number; expirationTime: string }> = {}) {
  const message = new SiweMessage({
    domain: over.domain ?? DOMAIN,
    address: account.address,
    statement: "Sign in to Cybermusic.",
    uri: `https://${over.domain ?? DOMAIN}`,
    version: "1",
    chainId: over.chainId ?? 84532,
    nonce,
    issuedAt: new Date().toISOString(),
    expirationTime: over.expirationTime,
  }).prepareMessage();
  const signature = await account.signMessage({ message });
  return { message, signature };
}

describe("verifySiweProof", () => {
  let db: Db;
  beforeEach(() => {
    db = memoryDb();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("accepts a valid proof with a server-issued nonce and returns the lowercase address", async () => {
    const proof = await signedProof(await issueSiweNonce(db));
    expect(await verifySiweProof(db, proof, DOMAIN)).toBe(account.address.toLowerCase());
  });

  it("rejects a replay: the nonce is single use", async () => {
    const proof = await signedProof(await issueSiweNonce(db));
    expect(await verifySiweProof(db, proof, DOMAIN)).not.toBeNull();
    expect(await verifySiweProof(db, proof, DOMAIN)).toBeNull();
  });

  it("rejects a nonce the server never issued", async () => {
    const proof = await signedProof("abcdefgh12345678");
    expect(await verifySiweProof(db, proof, DOMAIN)).toBeNull();
  });

  it("rejects an expired nonce", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const nonce = await issueSiweNonce(db);
    const proof = await signedProof(nonce);
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    expect(await verifySiweProof(db, proof, DOMAIN)).toBeNull();
  });

  it("rejects a message signed for another domain (phishing relay)", async () => {
    const proof = await signedProof(await issueSiweNonce(db), { domain: "evil.example" });
    expect(await verifySiweProof(db, proof, DOMAIN)).toBeNull();
  });

  it("does not burn the nonce when the domain is wrong", async () => {
    const nonce = await issueSiweNonce(db);
    expect(await verifySiweProof(db, await signedProof(nonce, { domain: "evil.example" }), DOMAIN)).toBeNull();
    expect(await verifySiweProof(db, await signedProof(nonce), DOMAIN)).not.toBeNull();
  });

  it("rejects a chain other than Base / Base Sepolia", async () => {
    const proof = await signedProof(await issueSiweNonce(db), { chainId: 1 });
    expect(await verifySiweProof(db, proof, DOMAIN)).toBeNull();
  });

  it("rejects a tampered message", async () => {
    const proof = await signedProof(await issueSiweNonce(db));
    const tampered = { ...proof, message: proof.message.replace("Sign in to Cybermusic.", "Sign in to something else.") };
    expect(await verifySiweProof(db, tampered, DOMAIN)).toBeNull();
  });

  it("rejects a signature from another key", async () => {
    const nonce = await issueSiweNonce(db);
    const proof = await signedProof(nonce);
    const other = privateKeyToAccount(generatePrivateKey());
    const forged = { ...proof, signature: await other.signMessage({ message: proof.message }) };
    expect(await verifySiweProof(db, forged, DOMAIN)).toBeNull();
  });

  it("rejects an expired message", async () => {
    const proof = await signedProof(await issueSiweNonce(db), {
      expirationTime: new Date(Date.now() - 1000).toISOString(),
    });
    expect(await verifySiweProof(db, proof, DOMAIN)).toBeNull();
  });

  it("rejects garbage", async () => {
    expect(await verifySiweProof(db, { message: "not siwe", signature: "0x00" }, DOMAIN)).toBeNull();
  });
});

describe("expectedSiweDomain", () => {
  const saved = { AUTH_URL: process.env.AUTH_URL, NEXTAUTH_URL: process.env.NEXTAUTH_URL };
  afterEach(() => {
    process.env.AUTH_URL = saved.AUTH_URL;
    process.env.NEXTAUTH_URL = saved.NEXTAUTH_URL;
    if (saved.AUTH_URL === undefined) delete process.env.AUTH_URL;
    if (saved.NEXTAUTH_URL === undefined) delete process.env.NEXTAUTH_URL;
  });

  it("prefers the configured URL over the request (Host cannot be chosen by the client)", () => {
    process.env.AUTH_URL = "https://cybermusic.example.workers.dev";
    expect(expectedSiweDomain("http://attacker.example/api/auth/callback/siwe")).toBe(
      "cybermusic.example.workers.dev"
    );
  });

  it("falls back to the request host in local dev", () => {
    delete process.env.AUTH_URL;
    delete process.env.NEXTAUTH_URL;
    expect(expectedSiweDomain("http://localhost:3000/api/auth/siwe")).toBe("localhost:3000");
  });
});
