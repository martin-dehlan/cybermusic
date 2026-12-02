import { test, expect } from "@playwright/test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const BASE_SEPOLIA_HEX = "0x14a34"; // 84532

/**
 * Real browser path: RainbowKit's connect modal → wagmi's injected connector → SIWE sign-in.
 * The page gets a minimal EIP-1193 `window.ethereum`; signing happens in Node with a throwaway key.
 */
test("browser wallet: connect via RainbowKit, then SIWE sign-in creates a session", async ({ page }) => {
  test.setTimeout(60_000); // cold `next dev` compiles /login, the auth routes and /main on first hit
  const account = privateKeyToAccount(generatePrivateKey());

  await page.exposeFunction("__e2eSign", (message: string) => account.signMessage({ message }));
  await page.addInitScript(
    ({ address, chainId }) => {
      const listeners: Record<string, Array<(arg: unknown) => void>> = {};
      let approved = false; // like a real wallet: no accounts until the user approves a connect
      const hexToText = (hex: string) =>
        new TextDecoder().decode(
          new Uint8Array((hex.slice(2).match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)))
        );
      const provider = {
        isMetaMask: false,
        async request({ method, params }: { method: string; params?: unknown[] }) {
          switch (method) {
            case "eth_requestAccounts":
              approved = true;
              return [address];
            case "eth_accounts":
              return approved ? [address] : [];
            case "eth_chainId":
              return chainId;
            case "net_version":
              return String(parseInt(chainId, 16));
            case "wallet_switchEthereumChain":
            case "wallet_requestPermissions":
            case "wallet_revokePermissions":
              return null;
            case "personal_sign": {
              const [data] = params as [string];
              const text = data.startsWith("0x") ? hexToText(data) : data;
              return (window as unknown as { __e2eSign: (m: string) => Promise<string> }).__e2eSign(text);
            }
            default:
              throw Object.assign(new Error(`e2e wallet: ${method} not supported`), { code: 4200 });
          }
        },
        on(event: string, fn: (arg: unknown) => void) {
          (listeners[event] ??= []).push(fn);
        },
        removeListener(event: string, fn: (arg: unknown) => void) {
          listeners[event] = (listeners[event] ?? []).filter((f) => f !== fn);
        },
      };
      Object.defineProperty(window, "ethereum", { value: provider, configurable: true });

      // Announce like real extension wallets do (EIP-6963); RainbowKit lists only announced
      // wallets or its own wallet entries, not a bare `window.ethereum`.
      const detail = Object.freeze({
        info: {
          uuid: "00000000-0000-4000-8000-0000000e2e00",
          name: "E2E Wallet",
          icon: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'/%3E",
          rdns: "test.cybermusic.e2e",
        },
        provider,
      });
      const announce = () =>
        window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
      window.addEventListener("eip6963:requestProvider", announce);
      announce();
    },
    { address: account.address, chainId: BASE_SEPOLIA_HEX }
  );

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
