/**
 * Cloudflare bindings for the running request, through the OpenNext adapter.
 *
 * `next dev`, `next build`, vitest and Playwright run on Node: there is no Worker context,
 * so this returns null and callers use their local fallback (SQLite, in-memory buckets).
 * Inside the Worker a missing binding is a deploy mistake and callers must fail instead of
 * falling back.
 */

// OpenNext stores the per-request context here (see @opennextjs/cloudflare cloudflare-context).
const OPENNEXT_CONTEXT = Symbol.for("__cloudflare-context__");

/** True inside a Cloudflare Worker. Two independent signals, so one misfire can't hide it. */
export function isWorkerRuntime(): boolean {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return ua === "Cloudflare-Workers" || (globalThis as Record<symbol, unknown>)[OPENNEXT_CONTEXT] !== undefined;
}

export async function cfEnv(): Promise<Record<string, unknown> | null> {
  if (!isWorkerRuntime()) return null;
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env } = await getCloudflareContext({ async: true });
  return env as unknown as Record<string, unknown>;
}
