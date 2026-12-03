"use client";

import { useCallback, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import { SiweMessage } from "siwe";
import { useAccount, useSignMessage, useSwitchChain } from "wagmi";
import { baseSepolia } from "wagmi/chains";
import { SIWE_CHAIN_IDS, SIWE_STATEMENTS, type SiwePurpose } from "@/lib/auth/siwe-shared";

/** Build a SIWE message for this site and purpose around a fresh server nonce and sign it. */
export async function signSiweProof(
  address: `0x${string}`,
  chainId: number,
  signMessageAsync: (args: { message: string }) => Promise<string>,
  purpose: SiwePurpose
) {
  const res = await fetch("/api/auth/siwe", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not start wallet sign-in");
  const { nonce } = (await res.json()) as { nonce: string };

  const message = new SiweMessage({
    domain: window.location.host,
    address,
    statement: SIWE_STATEMENTS[purpose],
    uri: window.location.origin,
    version: "1",
    chainId,
    nonce,
    issuedAt: new Date().toISOString(),
  }).prepareMessage();

  const signature = await signMessageAsync({ message });
  return { message, signature };
}

/**
 * The connected wallet, plus `sign(purpose)`: switch to a SIWE chain if needed, then sign a fresh
 * proof. Shared by sign-in and wallet linking.
 */
export function useSignSiweProof() {
  const { address, chainId } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();

  const sign = useCallback(
    async (purpose: SiwePurpose) => {
      if (!address || !chainId) throw new Error("No wallet connected");
      let signChainId = chainId;
      if (!(SIWE_CHAIN_IDS as readonly number[]).includes(chainId)) {
        await switchChainAsync({ chainId: baseSepolia.id });
        signChainId = baseSepolia.id;
      }
      return signSiweProof(address, signChainId, signMessageAsync, purpose);
    },
    [address, chainId, signMessageAsync, switchChainAsync]
  );

  return { address, ready: !!address && !!chainId, sign };
}

/** Sign in with the connected wallet (SIWE). */
export function useSiweSignIn() {
  const { ready, sign } = useSignSiweProof();
  const { update, status } = useSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signInWithWallet = useCallback(async () => {
    if (!ready) return false;
    setPending(true);
    setError(null);
    try {
      const proof = await sign("sign-in");
      const result = await signIn("siwe", { ...proof, redirect: false });
      if (!result || result.error) {
        setError("Wallet sign-in failed. Please try again.");
        return false;
      }
      await update();
      return true;
    } catch (err) {
      console.warn("[siwe] sign-in aborted", err);
      setError("Wallet sign-in was cancelled or failed.");
      return false;
    } finally {
      setPending(false);
    }
  }, [ready, sign, update]);

  // Wait for the first session fetch: on a cookie-less visit it sets the CSRF cookie, and a
  // sign-in racing it can end up with a token that doesn't match (Auth.js MissingCSRF).
  return { signInWithWallet, pending, error, canSign: ready && status !== "loading" };
}
