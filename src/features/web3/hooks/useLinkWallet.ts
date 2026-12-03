"use client";

import { useCallback, useState } from "react";
import { useSession } from "next-auth/react";
import { useSignSiweProof } from "./useSiweSignIn";

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

/** Link the connected wallet to the signed-in account, or unlink the account's wallet. */
export function useLinkWallet() {
  const { address: connected, ready, sign } = useSignSiweProof();
  const { update } = useSession();
  // update() without an argument is a plain GET and never runs the jwt "update" trigger;
  // with a (dummy) payload it POSTs, and the server re-reads the address from the database
  // (the payload itself is ignored, see src/lib/auth/index.ts).
  const refreshSession = useCallback(() => update({}), [update]);
  const [pending, setPending] = useState<"link" | "unlink" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const link = useCallback(async () => {
    if (!ready) return false;
    setPending("link");
    setError(null);
    try {
      const proof = await sign("link-wallet");
      const res = await fetch("/api/users/connect-wallet", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proof),
      });
      if (!res.ok) {
        setError(
          res.status === 409
            ? "This wallet already belongs to another Cybermusic account. Sign in with it to use that account."
            : await errorMessage(res, "Linking the wallet failed. Please try again.")
        );
        return false;
      }
      await refreshSession();
      return true;
    } catch (err) {
      console.warn("[wallet] link aborted", err);
      setError("Linking was cancelled or failed.");
      return false;
    } finally {
      setPending(null);
    }
  }, [ready, sign, refreshSession]);

  const unlink = useCallback(async () => {
    setPending("unlink");
    setError(null);
    try {
      const res = await fetch("/api/users/connect-wallet", { method: "DELETE" });
      if (!res.ok) {
        setError(await errorMessage(res, "Unlinking the wallet failed. Please try again."));
        return false;
      }
      await refreshSession();
      return true;
    } catch (err) {
      console.warn("[wallet] unlink failed", err);
      setError("Unlinking the wallet failed. Please try again.");
      return false;
    } finally {
      setPending(null);
    }
  }, [refreshSession]);

  return { connected, canLink: ready, link, unlink, pending, error };
}
