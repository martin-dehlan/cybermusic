"use client";

import { useEffect, useId, useState } from "react";
import { useEmailCode } from "../hooks/useEmailCode";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400";
const INPUT = `w-full px-3 py-2 bg-zinc-900 border border-zinc-800 rounded-lg text-sm ${FOCUS}`;
const BUTTON = `w-full py-2.5 border border-zinc-800 rounded-lg text-sm font-medium hover:bg-zinc-900 disabled:opacity-50 transition ${FOCUS}`;

/** Email sign-in with a one-time code (#61). `onSignedIn` runs once the session exists. */
export function EmailCodeSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const { step, pending, requestCode, submitCode, restart } = useEmailCode();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const emailId = useId();
  const codeId = useId();
  const errorId = useId();

  // Re-render once the resend wait is over, so the button turns on.
  const [now, setNow] = useState(() => Date.now());
  const resendAt = step.kind === "code" ? step.resendAt : 0;
  useEffect(() => {
    if (!resendAt) return;
    const left = resendAt - Date.now();
    if (left <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), left);
    return () => clearTimeout(t);
  }, [resendAt]);

  const error = step.error;
  const errorLine = error ? (
    <p id={errorId} role="alert" className="text-sm text-red-400">
      {error}
    </p>
  ) : null;

  if (step.kind === "email") {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void requestCode(email);
        }}
      >
        <label htmlFor={emailId} className="block text-xs text-zinc-400">
          Email
        </label>
        <input
          id={emailId}
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          className={INPUT}
        />
        {errorLine}
        <button type="submit" disabled={pending} className={BUTTON}>
          {pending ? "Sending code..." : "Email me a sign-in code"}
        </button>
      </form>
    );
  }

  const canResend = now >= step.resendAt && !pending;
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await submitCode(step.email, code)) onSignedIn();
      }}
    >
      <p role="status" className="text-sm text-zinc-300">
        We sent a 6-digit code to <span className="font-medium break-all">{step.email}</span>. It expires in 10
        minutes.
      </p>
      <label htmlFor={codeId} className="block text-xs text-zinc-400">
        Sign-in code
      </label>
      <input
        id={codeId}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        aria-invalid={!!error}
        aria-describedby={error ? errorId : undefined}
        className={`${INPUT} tracking-widest font-mono`}
      />
      {errorLine}
      <button type="submit" disabled={pending || code.length !== 6} className={BUTTON}>
        {pending ? "Signing in..." : "Sign in"}
      </button>
      <div className="flex justify-between text-xs text-zinc-400">
        <button
          type="button"
          onClick={() => {
            setCode("");
            restart();
          }}
          className={`underline hover:text-zinc-200 ${FOCUS}`}
        >
          Use another email
        </button>
        <button
          type="button"
          disabled={!canResend}
          onClick={() => void requestCode(step.email)}
          className={`underline hover:text-zinc-200 disabled:no-underline disabled:opacity-50 ${FOCUS}`}
        >
          Send a new code
        </button>
      </div>
    </form>
  );
}
