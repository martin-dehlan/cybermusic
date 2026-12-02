/**
 * Cloudflare bindings for the running request, through the OpenNext adapter.
 *
 * `next dev`, `next build`, vitest and Playwright run on Node: there is no Worker context,
 * so this returns null and callers use their local fallback (SQLite, in-memory buckets).
 * Inside the Worker runtime the context always exists, so a missing binding is a deploy
 * mistake and callers must fail instead of falling back.
 */
export function isWorkerRuntime(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

export async function cfEnv(): Promise<Record<string, unknown> | null> {
  if (!isWorkerRuntime()) return null;
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const { env } = await getCloudflareContext({ async: true });
  return env as unknown as Record<string, unknown>;
}
