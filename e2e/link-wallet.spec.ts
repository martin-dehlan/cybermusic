import { test, expect, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { SiweMessage } from "siwe";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { addOAuthIdentity, sessionCookie, sessionHeaders } from "./auth";
import { installMockWallet } from "./mock-wallet";
import { SIWE_STATEMENTS, type SiwePurpose } from "../src/lib/auth/siwe-shared";

// Own rate-limit bucket (keyed by client IP): parallel specs all come from localhost and
// share the 10/min connect-wallet limit otherwise.
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.42" } });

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

test("unlink: an OAuth account can unlink its wallet; the wallet can then link elsewhere", async ({ request, baseURL }) => {
  const userId = randomUUID();
  addOAuthIdentity(userId, `gh-${userId}`);
  const account = privateKeyToAccount(generatePrivateKey());
  const json = { "content-type": "application/json" };

  const link = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders(userId, json),
    data: await proofFor(request, baseURL!, account, "link-wallet"),
  });
  expect(link.status()).toBe(200);

  const unlink = await request.delete("/api/users/connect-wallet", { headers: await sessionHeaders(userId) });
  expect(unlink.status()).toBe(200);
  expect((await unlink.json()).address).toBeNull();
  expect((await (await request.get(`/api/users/${userId}`)).json()).address).toBeNull();

  // Unlinking twice is a no-op, not an error.
  expect((await request.delete("/api/users/connect-wallet", { headers: await sessionHeaders(userId) })).status()).toBe(200);

  // The freed wallet can be linked to another account.
  const other = randomUUID();
  addOAuthIdentity(other, `gh-${other}`);
  const relink = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders(other, json),
    data: await proofFor(request, baseURL!, account, "link-wallet"),
  });
  expect(relink.status()).toBe(200);
});

test("unlink: a wallet-only account cannot unlink its only sign-in (409)", async ({ request, baseURL }) => {
  const account = privateKeyToAccount(generatePrivateKey());
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  await request.post("/api/auth/callback/siwe", {
    form: { csrfToken, ...(await proofFor(request, baseURL!, account, "sign-in")) },
    maxRedirects: 0,
  });
  const session = await (await request.get("/api/auth/session")).json();
  expect(session?.user?.address).toBe(account.address.toLowerCase());

  const res = await request.delete("/api/users/connect-wallet");
  expect(res.status()).toBe(409);
  expect((await (await request.get("/api/auth/session")).json())?.user?.address).toBe(account.address.toLowerCase());
});

test("unlink needs a session (401)", async ({ request }) => {
  expect((await request.delete("/api/users/connect-wallet")).status()).toBe(401);
});

test("browser: link a wallet on the own profile, then unlink it", async ({ page, context, baseURL }) => {
  test.setTimeout(60_000); // cold `next dev` compiles /profile and the wallet chunk on first hit
  const userId = randomUUID();
  addOAuthIdentity(userId, `gh-${userId}`);
  await context.addCookies([await sessionCookie(userId, baseURL!)]);
  const account = privateKeyToAccount(generatePrivateKey());
  await installMockWallet(page, account);

  await page.goto(`/profile/${userId}`);
  const wallet = page.getByRole("region", { name: "Wallet" });
  await wallet.getByRole("button", { name: /connect wallet/i }).click();
  await page.getByRole("dialog").getByRole("button", { name: /e2e wallet/i }).click();

  await wallet.getByRole("button", { name: /^link 0x/i }).click();
  await expect(wallet.getByText(/linked wallet/i)).toBeVisible({ timeout: 15_000 });
  const linked = await (await page.request.get("/api/auth/session")).json();
  expect(linked?.user?.address).toBe(account.address.toLowerCase());

  await wallet.getByRole("button", { name: /unlink wallet/i }).click();
  await expect(wallet.getByRole("button", { name: /^link 0x/i })).toBeVisible({ timeout: 15_000 });
  expect((await (await page.request.get("/api/auth/session")).json())?.user?.address).toBeUndefined();
});
