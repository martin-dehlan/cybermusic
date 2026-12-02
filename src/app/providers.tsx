"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionProvider } from "next-auth/react";
import { ToastProvider } from "@/components/ui/Toast";

const queryClient = new QueryClient();

// Wallet providers (wagmi, RainbowKit) are not here: they wrap each wallet island instead,
// loaded in the browser only (src/features/web3/lazy.tsx).
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SessionProvider>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </QueryClientProvider>
    </SessionProvider>
  );
}
