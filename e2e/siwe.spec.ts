import { test, expect, type APIRequestContext } from "@playwright/test";
import { SiweMessage } from "siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { SEED } from "./global-setup";
import { sessionHeaders } from "./auth";
import { SIWE_STATEMENTS, type SiwePurpose } from "../src/lib/auth/siwe-shared";

/** Sign a SIWE message for this server with a throwaway key (generated per run). */
async function proofFor(
  request: APIRequestContext,
  baseURL: string,
  account: ReturnType<typeof privateKeyToAccount>,
  purpose: SiwePurpose
) {
  const { nonce } = await (await request.get("/api/auth/siwe")).json();
  const url = new URL(baseURL);
  const message = new SiweMessage({
    domain: url.host,
    address: account.address,
    statement: SIWE_STATEMENTS[purpose],
    uri: url.origin,
    version: "1",
    chainId: 84532,
    nonce,
    issuedAt: new Date().toISOString(),
  }).prepareMessage();
  return { message, signature: await account.signMessage({ message }) };
}

test("wallet sign-in: SIWE proof → Auth.js session → authenticated write", async ({ request, baseURL }) => {
  const account = privateKeyToAccount(generatePrivateKey());
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  const proof = await proofFor(request, baseURL!, account, "sign-in");

  const login = await request.post("/api/auth/callback/siwe", {
    form: { csrfToken, ...proof },
    maxRedirects: 0,
  });
  expect([302, 303]).toContain(login.status());
  expect(login.headers()["location"]).not.toContain("error");

  const session = await (await request.get("/api/auth/session")).json();
  expect(session?.user?.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(session.user.address).toBe(account.address.toLowerCase());

  const song = await request.post("/api/songs", { data: { name: "SIWE song", duration: 60, bpm: 120 } });
  expect(song.status()).toBe(201);

  // The same proof cannot be used twice.
  const replay = await request.post("/api/auth/callback/siwe", {
    form: { csrfToken, ...proof },
    maxRedirects: 0,
  });
  expect(replay.headers()["location"] ?? "").toContain("error");
});

test("wallet sign-in proof cannot be redeemed to link a wallet", async ({ request, baseURL }) => {
  const account = privateKeyToAccount(generatePrivateKey());
  const signInProof = await proofFor(request, baseURL!, account, "sign-in");
  const res = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders(SEED.userId, { "content-type": "application/json" }),
    data: signInProof,
  });
  expect(res.status()).toBe(401);
});

test("a wallet linked to one account cannot be linked to another (409)", async ({ request, baseURL }) => {
  const account = privateKeyToAccount(generatePrivateKey());

  const linkA = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders(SEED.userId, { "content-type": "application/json" }),
    data: await proofFor(request, baseURL!, account, "link-wallet"),
  });
  expect(linkA.status()).toBe(200);
  expect((await linkA.json()).address).toBe(account.address.toLowerCase());

  const linkB = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders("e2e-other-0000-0000-0000-000000000077", { "content-type": "application/json" }),
    data: await proofFor(request, baseURL!, account, "link-wallet"),
  });
  expect(linkB.status()).toBe(409);
});
