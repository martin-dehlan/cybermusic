/** Anything with request headers: NextRequest, or the plain Request Auth.js hands to authorize(). */
type RequestLike = Pick<Request, "headers">;
import { TooMany } from "./api-error";
import { cfEnv } from "./cf-env";

type Bucket = { count: number; resetAt: number };

interface KvNamespace {
  get(key: string, options: { type: "json" }): Promise<Bucket | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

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

// Only used when a RATE_LIMIT_KV binding is configured. None is on Workers Free: KV allows
// 1k writes/day per account, and this writes once per request. #6 replaces it.
async function getKvBinding(): Promise<KvNamespace | null> {
  const env = await cfEnv();
  return (env?.RATE_LIMIT_KV as KvNamespace | undefined) ?? null;
}

export interface RateLimitOptions {
  limit: number;
  windowMs: number;
  scope?: string;
}

function check(bucket: Bucket | null, now: number, opts: RateLimitOptions): Bucket {
  if (!bucket || now >= bucket.resetAt) {
    return { count: 1, resetAt: now + opts.windowMs };
  }
  if (bucket.count >= opts.limit) {
    const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
    throw TooMany("Rate limit exceeded", retryAfter);
  }
  return { count: bucket.count + 1, resetAt: bucket.resetAt };
}

export async function rateLimit(
  req: RequestLike,
  opts: RateLimitOptions
): Promise<void> {
  const now = Date.now();
  const key = `rl:${opts.scope ?? "global"}:${clientIp(req)}`;

  const kv = await getKvBinding();
  if (kv) {
    const current = await kv.get(key, { type: "json" });
    const next = check(current, now, opts);
    const ttl = Math.max(60, Math.ceil((next.resetAt - now) / 1000) + 1);
    await kv.put(key, JSON.stringify(next), { expirationTtl: ttl });
    return;
  }

  const next = check(memoryBuckets.get(key) ?? null, now, opts);
  memoryBuckets.set(key, next);
  if (memoryBuckets.size > 5000) {
    for (const [k, v] of memoryBuckets) if (v.resetAt < now) memoryBuckets.delete(k);
  }
}
