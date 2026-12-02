"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionProvider } from "next-auth/react";
import { ToastProvider } from "@/components/ui/Toast";
import { WalletRootMount } from "@/features/web3/lazy";

const queryClient = new QueryClient();

// Wallet providers (wagmi, RainbowKit) are not here: WalletRootMount loads them in the browser
// only, once per page, and fills the wallet slots (src/features/web3/lazy.tsx).
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          {children}
          <WalletRootMount />
        </ToastProvider>
      </QueryClientProvider>
    </SessionProvider>
  );
}
