"use client";

import { WagmiProvider } from "wagmi";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { config } from "@/features/web3/config/wagmi";
import "@rainbow-me/rainbowkit/styles.css";

/**
 * Wallet context for one wallet island. Only wallet components import this, and they are
 * only loaded in the browser (see ./lazy.tsx), so wagmi, RainbowKit and the wallet SDKs stay
 * out of the server bundle (Workers Free: 3 MiB). Islands share wagmi state through the one
 * `config`; the QueryClientProvider sits in the app's root providers.
 */
export function WalletProviders({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      <RainbowKitProvider theme={darkTheme()}>{children}</RainbowKitProvider>
    </WagmiProvider>
  );
}
