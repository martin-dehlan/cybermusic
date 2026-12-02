import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { base, baseSepolia } from "wagmi/chains";

const chains = [baseSepolia, base] as const;
const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

// RainbowKit's default config throws without a WalletConnect project id, which breaks
// `next build` on a clean clone or in CI without env. Without the id, fall back to
// injected browser wallets only (MetaMask, Rabby, …); WalletConnect needs the id.
if (!projectId && process.env.NODE_ENV === "production") {
  console.warn(
    "[wagmi] NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is not set: WalletConnect (mobile wallets) is disabled, only injected wallets work."
  );
}

export const config = projectId
  ? getDefaultConfig({ appName: "Cybermusic", projectId, chains, ssr: true })
  : createConfig({
      chains,
      connectors: [injected()],
      transports: { [baseSepolia.id]: http(), [base.id]: http() },
      ssr: true,
    });
