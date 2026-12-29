import { test, expect } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { installMockWallet } from "./mock-wallet";

/**
 * Real browser path: RainbowKit's connect modal → wagmi's injected connector → SIWE sign-in.
 * The page gets a minimal EIP-1193 `window.ethereum`; signing happens in Node with a throwaway key.
 * Only minting is tied to the test network (#140): a wallet on Base mainnet connects and signs in as
 * it is. Its user refuses to switch, so any request to do so would fail the test.
 */
for (const [network, chainIdHex] of [["Base Sepolia", "0x14a34"], ["Base mainnet", "0x2105"]]) {
  test(`browser wallet on ${network}: connect via RainbowKit, then SIWE sign-in creates a session`, async ({ page }) => {
    test.setTimeout(60_000); // cold `next dev` compiles /login, the auth routes and /main on first hit
    const account = privateKeyToAccount(generatePrivateKey());

    await installMockWallet(page, account, { chainIdHex, refuseSwitch: true });

    // Let SessionProvider's first /api/auth/session finish: on a cookie-less first visit it and
    // signIn's /api/auth/csrf would each mint a CSRF cookie, and a fast click races them.
    const firstSession = page.waitForResponse((r) => r.url().includes("/api/auth/session"));
    await page.goto("/login");
    await firstSession;
    await page.getByRole("main").getByRole("button", { name: /connect wallet/i }).click();

    const modal = page.getByRole("dialog");
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: /e2e wallet/i }).click();

    const signIn = page.getByRole("button", { name: /sign in with wallet/i });
    await expect(signIn).toBeEnabled();
    await signIn.click();

    await expect
      .poll(async () => (await (await page.request.get("/api/auth/session")).json())?.user?.address, {
        timeout: 15_000,
      })
      .toBe(account.address.toLowerCase());
    // The login page then redirects; the first /main compile in `next dev` can take a while.
    await expect(page).toHaveURL(/\/main/, { timeout: 30_000 });
  });
}
