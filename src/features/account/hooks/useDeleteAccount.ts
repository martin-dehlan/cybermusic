"use client";

import { useCallback, useState } from "react";
import { signOut } from "next-auth/react";
import { DELETE_CONFIRM_WORD } from "../schemas";

type State = { kind: "idle" } | { kind: "deleting" } | { kind: "error" } | { kind: "signedOut" };

/** Delete the signed-in account, then sign out and go home. */
export function useDeleteAccount() {
  const [state, setState] = useState<State>({ kind: "idle" });
  const remove = useCallback(async () => {
    setState({ kind: "deleting" });
    try {
      const res = await fetch("/api/users/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: DELETE_CONFIRM_WORD }),
      });
      // The session is gone (deleted on another tab, or expired): nothing to retry here.
      if (res.status === 401) return setState({ kind: "signedOut" });
      if (!res.ok) return setState({ kind: "error" });
      await signOut({ redirectTo: "/" });
    } catch {
      setState({ kind: "error" });
    }
  }, []);
  return { state, remove };
}
