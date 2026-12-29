"use client";

import { WagmiProvider } from "wagmi";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { config } from "@/features/web3/config/wagmi";
import "@rainbow-me/rainbowkit/styles.css";

/**
 * Wallet context for the page's one WalletRoot. Only wallet components import this, and they
 * are only loaded in the browser (see ../lazy.tsx), so wagmi, RainbowKit and the wallet SDKs stay
 * out of the server bundle (~4 MB less to parse at every cold start, which costs Worker CPU; #2).
 * The QueryClientProvider sits in the app's root providers.
 */
export function WalletProviders({ children }: { children: React.ReactNode }) {
  return (
    <WagmiProvider config={config}>
      {/* 0 = connect on whatever network the wallet is on. Otherwise RainbowKit asks for Base Sepolia
          first, and a refusal there would also block signing in. Minting asks by itself (#140). */}
      <RainbowKitProvider theme={darkTheme()} initialChain={0}>
        {children}
      </RainbowKitProvider>
    </WagmiProvider>
  );
}
