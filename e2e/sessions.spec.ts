import { test, expect, request as pwRequest } from "@playwright/test";
import { encode } from "next-auth/jwt";
import { SiweMessage } from "siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { E2E_AUTH_SECRET, sessionHeaders } from "./auth";
import { SEED } from "./global-setup";
import { SIWE_STATEMENTS } from "../src/lib/auth/siwe-shared";

const COOKIE = "authjs.session-token";
const newSong = { name: "Session song", duration: 60, bpm: 120 };

test("sign-out revokes the session: the old cookie no longer works", async ({ request, baseURL }) => {
  const account = privateKeyToAccount(generatePrivateKey());
  const { nonce } = await (await request.get("/api/auth/siwe")).json();
  const url = new URL(baseURL!);
  const message = new SiweMessage({
    domain: url.host,
    address: account.address,
    statement: SIWE_STATEMENTS["sign-in"],
    uri: url.origin,
    version: "1",
    chainId: 84532,
    nonce,
    issuedAt: new Date().toISOString(),
  }).prepareMessage();
  const signature = await account.signMessage({ message });

  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  await request.post("/api/auth/callback/siwe", { form: { csrfToken, message, signature }, maxRedirects: 0 });
  expect((await (await request.get("/api/auth/session")).json())?.user?.id).toBeTruthy();

  // http://localhost: authjs.session-token; https (preview): __Secure-authjs.session-token
  const session = (await request.storageState()).cookies.find((c) => c.name.endsWith(COOKIE));
  expect(session?.value).toBeTruthy();

  await request.post("/api/auth/signout", { form: { csrfToken }, maxRedirects: 0 });

  // Replay the pre-sign-out cookie from a fresh client.
  const replay = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { cookie: `${session!.name}=${session!.value}` } });
  try {
    expect(await (await replay.get("/api/auth/session")).json()).toBeNull();
    expect((await replay.post("/api/songs", { data: newSong })).status()).toBe(401);
  } finally {
    await replay.dispose();
  }
});

test("a validly signed JWT without a live session row is refused", async ({ request }) => {
  const token = await encode({
    token: { sub: SEED.userId, userId: SEED.userId, name: "E2E", sid: "never-registered" },
    secret: E2E_AUTH_SECRET,
    salt: COOKIE,
  });
  const res = await request.post("/api/songs", { headers: { cookie: `${COOKIE}=${token}` }, data: newSong });
  expect(res.status()).toBe(401);

  const noSid = await encode({ token: { sub: SEED.userId, userId: SEED.userId }, secret: E2E_AUTH_SECRET, salt: COOKIE });
  const res2 = await request.post("/api/songs", { headers: { cookie: `${COOKIE}=${noSid}` }, data: newSong });
  expect(res2.status()).toBe(401);
});

test("CSRF: a cross-site write with the user's cookie is refused", async ({ request }) => {
  const crossSite = await request.post("/api/songs", {
    headers: await sessionHeaders(SEED.userId, { "sec-fetch-site": "cross-site" }),
    data: newSong,
  });
  expect(crossSite.status()).toBe(403);

  const foreignOrigin = await request.post("/api/songs", {
    headers: await sessionHeaders(SEED.userId, { origin: "https://evil.example" }),
    data: newSong,
  });
  expect(foreignOrigin.status()).toBe(403);

  const sameOrigin = await request.post("/api/songs", {
    headers: await sessionHeaders(SEED.userId, { "sec-fetch-site": "same-origin" }),
    data: newSong,
  });
  expect(sameOrigin.status()).toBe(201);
});
