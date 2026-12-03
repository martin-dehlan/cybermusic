"use client";

import { useSession } from "next-auth/react";

/**
 * Auth state for the UI. Logged in means an Auth.js session (wallet via SIWE, or OAuth).
 * `address` is the wallet linked to the account (from the session), not whatever wallet the
 * browser has connected: the server only trusts the session. No wagmi here, so pages using
 * this hook keep wallet code out of the server bundle.
 */
export function useAuth() {
  const { data: session, status } = useSession();
  const address = (session?.user as { address?: string } | undefined)?.address;

  const userId = session?.user?.id ?? null;
  // Display name, else the short wallet address, else a plain label: an account without a name
  // or wallet (cleared in the profile form) still gets its navbar link.
  const userName = userId
    ? session?.user?.name || (address ? address.slice(0, 6) + "..." + address.slice(-4) : "Your profile")
    : null;

  return {
    isLoggedIn: !!userId,
    isLoading: status === "loading",
    userId,
    userName,
    hasWallet: !!address,
    address,
    session,
  };
}
