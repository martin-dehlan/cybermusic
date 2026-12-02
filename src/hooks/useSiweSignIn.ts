"use client";

import { useCallback, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import { SiweMessage } from "siwe";
import { useAccount, useSignMessage } from "wagmi";

/** Build a SIWE message for this site around a fresh server nonce and sign it. */
export async function signSiweProof(
  address: `0x${string}`,
  chainId: number,
  signMessageAsync: (args: { message: string }) => Promise<string>,
  statement: string
) {
  const res = await fetch("/api/auth/siwe", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not start wallet sign-in");
  const { nonce } = (await res.json()) as { nonce: string };

  const message = new SiweMessage({
    domain: window.location.host,
    address,
    statement,
    uri: window.location.origin,
    version: "1",
    chainId,
    nonce,
    issuedAt: new Date().toISOString(),
  }).prepareMessage();

  const signature = await signMessageAsync({ message });
  return { message, signature };
}

/** Sign in with the connected wallet (SIWE). */
export function useSiweSignIn() {
  const { address, chainId } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { update } = useSession();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signInWithWallet = useCallback(async () => {
    if (!address || !chainId) return false;
    setPending(true);
    setError(null);
    try {
      const proof = await signSiweProof(
        address,
        chainId,
        signMessageAsync,
        "Sign in to Cybermusic."
      );
      const result = await signIn("siwe", { ...proof, redirect: false });
      if (!result || result.error) {
        setError("Wallet sign-in failed. Check the network (Base Sepolia) and try again.");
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
  }, [address, chainId, signMessageAsync, update]);

  return { signInWithWallet, pending, error, canSign: !!address && !!chainId };
}
