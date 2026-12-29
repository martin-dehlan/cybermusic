"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAccount } from "wagmi";
import { useSiweSignIn } from "@/features/web3/hooks/useSiweSignIn";

// Same outline as the other sign-in buttons on the login page.
const CONNECT_BUTTON =
  "w-full py-2.5 border border-zinc-800 rounded-lg text-sm font-medium hover:bg-zinc-500/10 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400";

export function WalletSignInInner() {
  const { isConnected } = useAccount();
  const { signInWithWallet, pending, error, canSign } = useSiweSignIn();
  return (
    <div className="flex flex-col items-center gap-3">
      {isConnected ? (
        <ConnectButton />
      ) : (
        // Own markup: slots render outside RainbowKit's [data-rk] root, so its button has no styles here.
        <ConnectButton.Custom>
          {({ openConnectModal, mounted }) => (
            <button type="button" onClick={openConnectModal} disabled={!mounted} className={CONNECT_BUTTON}>
              Connect Wallet
            </button>
          )}
        </ConnectButton.Custom>
      )}
      {isConnected && (
        <button
          type="button"
          onClick={() => signInWithWallet()}
          disabled={pending || !canSign}
          className="w-full py-2.5 bg-foreground text-background rounded-lg text-sm font-medium hover:opacity-90 transition disabled:opacity-50"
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
