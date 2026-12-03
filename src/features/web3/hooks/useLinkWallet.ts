"use client";

import { useCallback, useState } from "react";
import { useSession } from "next-auth/react";
import { useSignSiweProof } from "./useSiweSignIn";

function failureText(status: number, action: "link" | "unlink"): string {
  if (status === 401) return "Your session ended. Sign in again, then retry.";
  if (status === 429) return "Too many attempts. Wait a minute, then try again.";
  if (status === 409) {
    return action === "link"
      ? "This wallet already belongs to another Cybermusic account. Sign in with it to use that account."
      : "This wallet is your only way to sign in. Add another login before unlinking it.";
  }
  return action === "link" ? "Linking the wallet failed. Please try again." : "Unlinking the wallet failed. Please try again.";
}

const LINKED = "Wallet linked.";
const UNLINKED = "Wallet unlinked. Sessions it signed in were ended.";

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
  const [status, setStatus] = useState<string | null>(null);

  const link = useCallback(async () => {
    if (!ready) return false;
    setPending("link");
    setError(null);
    setStatus(null);
    try {
      const proof = await sign("link-wallet");
      const res = await fetch("/api/users/connect-wallet", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(proof),
      });
      if (!res.ok) {
        setError(failureText(res.status, "link"));
        return false;
      }
      await refreshSession();
      setStatus(LINKED);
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
    setStatus(null);
    try {
      const res = await fetch("/api/users/connect-wallet", { method: "DELETE" });
      if (!res.ok) {
        setError(failureText(res.status, "unlink"));
        return false;
      }
      const session = await refreshSession();
      if (!session) {
        // This device was signed in with the wallet just unlinked, so its session ended too.
        window.location.assign("/login?reason=wallet-unlinked");
        return true;
      }
      setStatus(UNLINKED);
      return true;
    } catch (err) {
      console.warn("[wallet] unlink failed", err);
      setError("Unlinking the wallet failed. Please try again.");
      return false;
    } finally {
      setPending(null);
    }
  }, [refreshSession]);

  return { connected, canLink: ready, link, unlink, pending, error, status };
}
