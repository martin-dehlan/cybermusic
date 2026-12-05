"use client";

import { signIn } from "next-auth/react";
import { useCallback, useState } from "react";

export type EmailCodeStep =
  | { kind: "email"; error?: string }
  | { kind: "code"; email: string; error?: string; resendAt: number };

/**
 * Email sign-in with a one-time code (#61): ask for a code, then sign in with it through the
 * "email-code" provider. Errors are fixed sentences; the server's own text is shown only for
 * the limits it explains (wait, too many, busy).
 */
export function useEmailCode() {
  const [step, setStep] = useState<EmailCodeStep>({ kind: "email" });
  const [pending, setPending] = useState(false);

  const requestCode = useCallback(async (email: string) => {
    setPending(true);
    try {
      const res = await fetch("/api/auth/email/code", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email }),
      });
      if (res.ok) {
        setStep({ kind: "code", email: email.trim().toLowerCase(), resendAt: Date.now() + 60_000 });
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      const known = res.status === 400 || res.status === 429 || res.status === 503 || res.status === 502;
      const error = known && body.error ? body.error : "The code could not be sent. Try again in a minute.";
      setStep((s) => (s.kind === "code" ? { ...s, error } : { kind: "email", error }));
    } catch {
      const error = "The code could not be sent. Check your connection and try again.";
      setStep((s) => (s.kind === "code" ? { ...s, error } : { kind: "email", error }));
    } finally {
      setPending(false);
    }
  }, []);

  /** True when signed in; the caller navigates. */
  const submitCode = useCallback(async (email: string, code: string): Promise<boolean> => {
    setPending(true);
    try {
      const res = await signIn("email-code", { email, code: code.trim(), redirect: false });
      if (res && !res.error) return true;
      setStep((s) =>
        s.kind === "code"
          ? { ...s, error: "That code is wrong or has expired. After 5 tries a code stops working: ask for a new one." }
          : s
      );
      return false;
    } catch {
      setStep((s) => (s.kind === "code" ? { ...s, error: "Sign-in failed. Check your connection and try again." } : s));
      return false;
    } finally {
      setPending(false);
    }
  }, []);

  const restart = useCallback(() => setStep({ kind: "email" }), []);

  return { step, pending, requestCode, submitCode, restart };
}
