"use client";

import { useSession } from "next-auth/react";
import { useAccount } from "wagmi";

/**
 * Auth state for the UI. Logged in means an Auth.js session (wallet via SIWE, or OAuth).
 * A connected wallet alone is not a login: the server only trusts the session.
 */
export function useAuth() {
  const { data: session, status } = useSession();
  const { address, isConnected } = useAccount();

  const userId = session?.user?.id ?? null;
  const userName =
    session?.user?.name ??
    (address ? address.slice(0, 6) + "..." + address.slice(-4) : null);

  return {
    isLoggedIn: !!userId,
    isLoading: status === "loading",
    userId,
    userName,
    hasWallet: isConnected,
    address,
    session,
  };
}
