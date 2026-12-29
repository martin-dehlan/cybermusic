import type { Page } from "@playwright/test";
import type { PrivateKeyAccount } from "viem/accounts";

const BASE_SEPOLIA_HEX = "0x14a34"; // 84532

/**
 * Give the page a minimal EIP-1193 wallet, announced via EIP-6963 like real extension wallets
 * (RainbowKit lists only announced wallets or its own entries, not a bare `window.ethereum`).
 * Signing happens in Node with `account`; the key never reaches the page. With `txHash` the wallet
 * "sends" transactions: it returns that hash and does nothing else, so no chain ever sees one.
 * It starts on `chainIdHex` (Base Sepolia by default); with `refuseSwitch` its user declines every
 * request to change the network.
 */
export async function installMockWallet(
  page: Page,
  account: PrivateKeyAccount,
  opts: { txHash?: string; chainIdHex?: string; refuseSwitch?: boolean } = {}
) {
  await page.exposeFunction("__e2eSign", (message: string) => account.signMessage({ message }));
  await page.addInitScript(
    ({ address, chainId, txHash, refuseSwitch }) => {
      const listeners: Record<string, Array<(arg: unknown) => void>> = {};
      let chain = chainId;
      let approved = false; // like a real wallet: no accounts until the user approves a connect
      const hexToText = (hex: string) =>
        new TextDecoder().decode(
          new Uint8Array((hex.slice(2).match(/.{2}/g) ?? []).map((b) => parseInt(b, 16)))
        );
      const setChain = (hex: string) => {
        chain = hex;
        listeners.chainChanged?.forEach((fn) => fn(hex));
      };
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
              return chain;
            case "net_version":
              return String(parseInt(chain, 16));
            case "wallet_switchEthereumChain":
              if (refuseSwitch) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
              setChain((params as [{ chainId: string }])[0].chainId);
              return null;
            case "wallet_requestPermissions":
            case "wallet_revokePermissions":
              return null;
            case "personal_sign": {
              const [data] = params as [string];
              const text = data.startsWith("0x") ? hexToText(data) : data;
              return (window as unknown as { __e2eSign: (m: string) => Promise<string> }).__e2eSign(text);
            }
            case "eth_sendTransaction":
              if (txHash) {
                const w = window as unknown as { __e2eSentOn?: string[] };
                (w.__e2eSentOn ??= []).push(chain);
                return txHash;
              }
            // falls through: without a hash this wallet cannot send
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
      // The user picks another network inside the wallet: see `switchMockWalletChain`.
      (window as unknown as { __e2eSetChain: (hex: string) => void }).__e2eSetChain = setChain;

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
    { address: account.address, chainId: opts.chainIdHex ?? BASE_SEPOLIA_HEX, txHash: opts.txHash, refuseSwitch: opts.refuseSwitch }
  );
}

/** Change the network inside the mock wallet, as its user would; the page gets `chainChanged`. */
export async function switchMockWalletChain(page: Page, chainIdHex: string) {
  await page.evaluate((hex) => (window as unknown as { __e2eSetChain: (hex: string) => void }).__e2eSetChain(hex), chainIdHex);
}

/** The network of each transaction the page sent through the mock wallet. */
export function sentOnChains(page: Page) {
  return page.evaluate(() => (window as unknown as { __e2eSentOn?: string[] }).__e2eSentOn ?? []);
}
