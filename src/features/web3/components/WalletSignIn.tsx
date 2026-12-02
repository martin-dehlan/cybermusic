"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount } from "wagmi";
import { useSiweSignIn } from "@/features/auth/hooks/useSiweSignIn";
import { WalletProviders } from "./WalletProviders";

function WalletSignInInner() {
  const { isConnected } = useAccount();
  const { signInWithWallet, pending, error, canSign } = useSiweSignIn();
  return (
    <div className="flex flex-col items-center gap-3">
      <ConnectButton label="Connect Wallet" />
      {isConnected && (
        <button
          type="button"
          onClick={() => signInWithWallet()}
          disabled={pending || !canSign}
          className="w-full py-2.5 bg-white text-black rounded-lg text-sm font-medium hover:bg-zinc-200 transition disabled:opacity-50"
        >
          {pending ? "Check your wallet…" : "Sign in with wallet"}
        </button>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-400 text-center">
          {error}
        </p>
      )}
    </div>
  );
}

export default function WalletSignIn() {
  return (
    <WalletProviders>
      <WalletSignInInner />
    </WalletProviders>
  );
}
