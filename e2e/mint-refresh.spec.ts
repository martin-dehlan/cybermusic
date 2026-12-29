import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sessionCookie, sessionHeaders } from "./auth";
import { installMockWallet, sentOnChains, switchMockWalletChain } from "./mock-wallet";
import { uploadAudio, uploadMetadata } from "./upload-helpers";
import { LICENCE_VERSION } from "../src/lib/licence";

test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.106" } });

const TX = `0x${"ab".repeat(32)}`;
const BLOCK = `0x${"cd".repeat(32)}`;

/**
 * Nothing reaches a chain: the page's wallet only hands back a made-up hash, and every request
 * that leaves localhost is answered here (the RPC node's receipt) or dropped.
 */
test("a mint waits for the test network (#140); after it the song page says minted without a reload (#106)", async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000);
  const account = privateKeyToAccount(generatePrivateKey());
  await installMockWallet(page, account, { txHash: TX });
  await page.route(
    (url) => url.hostname !== "localhost",
    async (route) => {
      const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
      if (!body?.method) return route.abort();
      const results: Record<string, unknown> = {
        eth_chainId: "0x14a34",
        eth_blockNumber: "0x10",
        eth_getTransactionReceipt: {
          transactionHash: TX,
          transactionIndex: "0x0",
          blockHash: BLOCK,
          blockNumber: "0xf",
          from: account.address,
          to: "0x00000000000000000000000000000000000000e2",
          cumulativeGasUsed: "0x1",
          gasUsed: "0x1",
          effectiveGasPrice: "0x1",
          contractAddress: null,
          logs: [],
          logsBloom: `0x${"0".repeat(512)}`,
          status: "0x1",
          type: "0x2",
        },
      };
      return route.fulfill({ json: { jsonrpc: "2.0", id: body.id, result: results[body.method] ?? null } });
    }
  );

  // A song that is ready to mint: one take, a mix and its metadata.
  const owner = randomUUID();
  const auth = await sessionHeaders(owner, { "content-type": "application/json" });
  const song = (await (
    await request.post("/api/songs", { headers: auth, data: { name: "Mint me", duration: 30, bpm: 120 } })
  ).json()) as { id: number };
  const track = (await (
    await request.post("/api/tracks", { headers: auth, data: { songId: song.id, instrument: "Bass" } })
  ).json()) as { id: number };
  const take = await uploadAudio(request, auth);
  expect((await request.put(`/api/tracks/${track.id}/upload`, { headers: auth, data: { ipfsUrl: take.url, rightsVersion: LICENCE_VERSION } })).status()).toBe(200);
  const meta = await uploadMetadata(request, auth);
  const patched = await request.patch(`/api/songs/${song.id}`, {
    headers: auth,
    data: { status: "meta", ipfs_url: take.url, meta_url: meta.url },
  });
  expect(patched.status()).toBe(200);

  await context.addCookies([await sessionCookie(owner, baseURL!)]);
  await page.goto(`/song/${song.id}`);
  const header = page.getByText(/120 BPM/).first();
  await expect(header).toContainText("meta");

  await page.getByRole("button", { name: "Connect Wallet to Mint" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /e2e wallet/i }).click();

  // On Base mainnet, where a mint would cost real money, there is only the switch.
  const mint = page.getByRole("button", { name: "Mint NFT" });
  await expect(mint).toBeVisible();
  await switchMockWalletChain(page, "0x2105");
  await expect(mint).toHaveCount(0);
  await page.getByRole("button", { name: "Switch to Base Sepolia" }).click();
  await mint.click();

  await expect(page.getByText("Your NFT was minted")).toBeVisible({ timeout: 20_000 });
  await expect(header).toContainText("minted");
  await expect(page.getByRole("link", { name: "View on Basescan" })).toHaveAttribute("href", new RegExp(TX));
  expect(await sentOnChains(page)).toEqual(["0x14a34"]);
});
