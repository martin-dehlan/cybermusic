/**
 * Server-side error reporting. Same API as before (captureError, Sentry.captureMessage), but it
 * writes to Workers logs (observability is on in wrangler.jsonc) instead of importing
 * @sentry/nextjs: that SDK targets Node and added ~1.9 MB to every Worker cold start (#2).
 * Client-side Sentry stays in instrumentation-client.ts. A Workers-native reporter can
 * replace this later without touching callers.
 */
type Level = "fatal" | "error" | "warning" | "info" | "debug";

export function captureError(err: unknown, context?: Record<string, unknown>) {
  console.error("[error]", err instanceof Error ? (err.stack ?? err.message) : err, context ?? {});
}

function captureMessage(message: string, opts?: { level?: Level; tags?: Record<string, string> }) {
  const line = ["[message]", opts?.level ?? "info", message, opts?.tags ?? {}] as const;
  if (opts?.level === "error" || opts?.level === "fatal") console.error(...line);
  else console.warn(...line);
}

export const Sentry = { captureMessage };
