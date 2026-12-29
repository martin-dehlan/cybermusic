/** Anything with request headers: NextRequest, or the plain Request Auth.js hands to authorize(). */
type RequestLike = Pick<Request, "headers">;
import { TooMany } from "./api-error";
import { cfEnv } from "./cf-env";

type Bucket = { count: number; resetAt: number };

/** The Workers Rate Limiting binding: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ */
interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The binding counts in windows of 10 or 60 seconds; every limit here uses 60. */
export const RATE_LIMIT_WINDOW_MS = 60_000;

/**
 * The limits a route can ask for. The number is fixed per binding, so each one has its own in
 * `ratelimits` of wrangler.jsonc (rate-limit.test.ts compares the two).
 */
export const RATE_LIMIT_BINDINGS = {
  5: "RATE_LIMIT_5",
  10: "RATE_LIMIT_10",
  20: "RATE_LIMIT_20",
  30: "RATE_LIMIT_30",
  60: "RATE_LIMIT_60",
} as const;

const memoryBuckets = new Map<string, Bucket>();

/**
 * An IPv6 address as its /64 network ("2001:db8:0:1::/64"): one host usually gets a whole /64
 * and can switch addresses inside it at will, so limits count the network. IPv4 (also an
 * IPv4-mapped IPv6 address) comes back as the IPv4 address; anything else unchanged.
 */
export function limitKeyOfIp(ip: string): string {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return mapped[1];
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail !== undefined && tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return ip;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

/**
 * The client's address for limits (IPv6 as its /64, see limitKeyOfIp). On Cloudflare
 * `cf-connecting-ip` is set by the edge and can't be forged; `x-forwarded-for` (the client can
 * send its own) is only the fallback for dev and e2e.
 */
export function clientIp(req: RequestLike): string {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf) return limitKeyOfIp(cf.trim());
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return limitKeyOfIp(fwd.split(",")[0].trim());
  const real = req.headers.get("x-real-ip");
  if (real) return limitKeyOfIp(real.trim());
  return "unknown";
}

export interface RateLimitOptions {
  /** Requests per client and scope in one window. A new number needs a binding of its own. */
  limit: keyof typeof RATE_LIMIT_BINDINGS;
  windowMs: typeof RATE_LIMIT_WINDOW_MS;
  scope?: string;
}

/** Fixed windows in memory: only for Node (dev, tests, e2e), where one process sees every request. */
function checkMemory(key: string, opts: RateLimitOptions): void {
  const now = Date.now();
  const bucket = memoryBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    memoryBuckets.set(key, { count: 1, resetAt: now + opts.windowMs });
    if (memoryBuckets.size > 5000) {
      for (const [k, v] of memoryBuckets) if (v.resetAt < now) memoryBuckets.delete(k);
    }
    return;
  }
  if (bucket.count >= opts.limit) {
    throw TooMany("Rate limit exceeded", Math.ceil((bucket.resetAt - now) / 1000));
  }
  bucket.count += 1;
}

/**
 * Answers 429 when a client goes over the limit. In the Worker the count is approximate and per
 * Cloudflare location, so this only slows down abuse. A limit that has to be exact, or longer
 * than a minute, is counted in D1 by the feature (sign-in codes, notices, reports, quotas).
 */
export async function rateLimit(req: RequestLike, opts: RateLimitOptions): Promise<void> {
  const key = `${opts.scope ?? "global"}:${clientIp(req)}`;

  const env = await cfEnv();
  if (!env) return checkMemory(key, opts);

  const name = RATE_LIMIT_BINDINGS[opts.limit];
  const binding = env[name] as RateLimitBinding | undefined;
  if (!binding) throw new Error(`Missing rate limit binding ${name}`);
  const { success } = await binding.limit({ key });
  // The binding doesn't say when the window ends, so name the longest wait.
  if (!success) throw TooMany("Rate limit exceeded", opts.windowMs / 1000);
}
