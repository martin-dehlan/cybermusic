"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { useLinkWallet } from "@/features/web3/hooks/useLinkWallet";

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/** Own-profile wallet settings: link the connected wallet, or unlink the account's wallet. */
export function LinkWalletInner() {
  const { address: linked } = useAuth();
  const { connected, canLink, link, unlink, pending, error } = useLinkWallet();

  return (
    <div className="flex flex-col gap-3">
      {linked ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm">
            Linked wallet <span className="font-mono text-zinc-300">{short(linked)}</span>
          </p>
          <button
            type="button"
            onClick={() => unlink()}
            disabled={pending !== null}
            className="px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition disabled:opacity-50"
          >
            {pending === "unlink" ? "Unlinking…" : "Unlink wallet"}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <ConnectButton label="Connect Wallet" showBalance={false} />
          {connected && (
            <button
              type="button"
              onClick={() => link()}
              disabled={pending !== null || !canLink}
              className="px-3 py-1.5 bg-white text-black rounded-lg text-sm font-medium hover:bg-zinc-200 transition disabled:opacity-50"
            >
              {pending === "link" ? "Check your wallet…" : `Link ${short(connected)}`}
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
