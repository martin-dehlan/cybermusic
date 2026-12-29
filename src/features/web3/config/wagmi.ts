import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { baseSepolia } from "wagmi/chains";

/**
 * The only network the app sends transactions on (#140). Base mainnet costs real money: it joins
 * the config only when the owner decides on a mainnet launch. Signing in is not tied to it, see
 * SIWE_CHAIN_IDS.
 */
export const MINT_CHAIN = baseSepolia;

const chains = [MINT_CHAIN] as const;
const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

// RainbowKit's default config throws without a WalletConnect project id, which breaks
// `next build` on a clean clone or in CI without env. Without the id, fall back to
// injected browser wallets only (MetaMask, Rabby, …); WalletConnect needs the id.
if (!projectId && process.env.NODE_ENV === "production") {
  console.warn(
    "[wagmi] NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is not set: WalletConnect (mobile wallets) is disabled, only injected wallets work."
  );
}

/**
 * RainbowKit's `initialChain`. 0 = connect on whatever network the wallet is on; otherwise RainbowKit
 * asks for Base Sepolia first, and a refusal there also blocks signing in (#140). With a WalletConnect
 * id its default stays, because the Base Account wallet in that list cannot connect with 0.
 */
export const CONNECT_CHAIN_ID = projectId ? undefined : 0;

export const config = projectId
  ? getDefaultConfig({ appName: "Cybermusic", projectId, chains, ssr: true })
  : createConfig({
      chains,
      connectors: [injected()],
      transports: { [MINT_CHAIN.id]: http() },
      ssr: true,
    });
