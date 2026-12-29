import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, it, expect, vi } from "vitest";
import { RATE_LIMIT_BINDINGS, RATE_LIMIT_WINDOW_MS, rateLimit } from "./rate-limit";
import { HttpError } from "./api-error";
import { cfEnv } from "./cf-env";

vi.mock("./cf-env", () => ({ cfEnv: vi.fn(async () => null) }));

function makeReq(ip: string): Parameters<typeof rateLimit>[0] {
  return {
    headers: new Headers({ "x-forwarded-for": ip }),
  } as unknown as Parameters<typeof rateLimit>[0];
}

describe("rateLimit (in-memory fallback)", () => {
  it("allows up to limit within window", async () => {
    const req = makeReq("10.0.0.1");
    for (let i = 0; i < 5; i++) {
      await expect(
        rateLimit(req, { limit: 5, windowMs: 60_000, scope: "test-ok" })
      ).resolves.toBeUndefined();
    }
  });

  it("throws 429 when limit exceeded", async () => {
    const req = makeReq("10.0.0.2");
    for (let i = 0; i < 5; i++) {
      await rateLimit(req, { limit: 5, windowMs: 60_000, scope: "test-over" });
    }
    let err: unknown;
    try {
      await rateLimit(req, { limit: 5, windowMs: 60_000, scope: "test-over" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(429);
  });

  it("resets after window elapses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const req = makeReq("10.0.0.3");
    for (let i = 0; i < 5; i++) await rateLimit(req, { limit: 5, windowMs: 60_000, scope: "test-reset" });
    await expect(
      rateLimit(req, { limit: 5, windowMs: 60_000, scope: "test-reset" })
    ).rejects.toBeInstanceOf(HttpError);

    vi.advanceTimersByTime(60_100);
    await expect(
      rateLimit(req, { limit: 5, windowMs: 60_000, scope: "test-reset" })
    ).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it("isolates different IPs", async () => {
    const reqA = makeReq("10.0.0.4");
    const reqB = makeReq("10.0.0.5");
    for (let i = 0; i < 5; i++) await rateLimit(reqA, { limit: 5, windowMs: 60_000, scope: "test-ips" });
    await expect(
      rateLimit(reqB, { limit: 5, windowMs: 60_000, scope: "test-ips" })
    ).resolves.toBeUndefined();
  });

  it("isolates different scopes", async () => {
    const req = makeReq("10.0.0.6");
    for (let i = 0; i < 5; i++) await rateLimit(req, { limit: 5, windowMs: 60_000, scope: "scope-a" });
    await expect(
      rateLimit(req, { limit: 5, windowMs: 60_000, scope: "scope-b" })
    ).resolves.toBeUndefined();
  });
});

describe("rateLimit with a plain Request (Auth.js authorize)", () => {
  it("limits by client key like a NextRequest", async () => {
    const { rateLimit } = await import("./rate-limit");
    const req = new Request("http://localhost/api/auth/callback/siwe", {
      headers: { "x-forwarded-for": "203.0.113.77" },
    });
    for (let i = 0; i < 5; i++) await rateLimit(req, { limit: 5, windowMs: 60_000, scope: "plain-request-test" });
    await expect(rateLimit(req, { limit: 5, windowMs: 60_000, scope: "plain-request-test" })).rejects.toMatchObject({ status: 429 });
  });
});

describe("rateLimit in the Worker", () => {
  afterEach(() => {
    vi.mocked(cfEnv).mockImplementation(async () => null);
  });

  const req = { headers: new Headers({ "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "1.2.3.4" }) };

  it("asks the binding of its limit, keyed by scope and the address Cloudflare saw", async () => {
    const limit = vi.fn(async () => ({ success: true }));
    vi.mocked(cfEnv).mockResolvedValue({ RATE_LIMIT_10: { limit } });
    await rateLimit(req, { limit: 10, windowMs: 60_000, scope: "worker" });
    expect(limit).toHaveBeenCalledExactlyOnceWith({ key: "worker:203.0.113.5" });
  });

  it("throws 429 with a wait when the binding refuses", async () => {
    vi.mocked(cfEnv).mockResolvedValue({ RATE_LIMIT_10: { limit: async () => ({ success: false }) } });
    await expect(rateLimit(req, { limit: 10, windowMs: 60_000, scope: "worker" })).rejects.toMatchObject({
      status: 429,
      details: { retryAfter: 60 },
    });
  });

  it("fails instead of counting in memory when the binding is missing", async () => {
    vi.mocked(cfEnv).mockResolvedValue({});
    await expect(rateLimit(req, { limit: 10, windowMs: 60_000, scope: "worker" })).rejects.toThrow("RATE_LIMIT_10");
  });

  it("has every binding in wrangler.jsonc, with the same limit and window, and no KV", () => {
    const { config } = ts.parseConfigFileTextToJson("wrangler.jsonc", readFileSync("wrangler.jsonc", "utf8"));
    const configured = config.ratelimits.map((r: { name: string; simple: { limit: number; period: number } }) => [
      r.name,
      r.simple.limit,
      r.simple.period * 1000,
    ]);
    expect(configured).toEqual(
      Object.entries(RATE_LIMIT_BINDINGS).map(([limit, name]) => [name, Number(limit), RATE_LIMIT_WINDOW_MS])
    );
    const ids = config.ratelimits.map((r: { namespace_id: string }) => r.namespace_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(config.kv_namespaces).toBeUndefined();
  });
});

describe("clientIp", () => {
  it("prefers Cloudflare's cf-connecting-ip over a client-sent x-forwarded-for", async () => {
    const { clientIp } = await import("./rate-limit");
    const h = (o: Record<string, string>) => ({ headers: new Headers(o) });
    expect(clientIp(h({ "cf-connecting-ip": "203.0.113.5", "x-forwarded-for": "1.2.3.4" }))).toBe("203.0.113.5");
    expect(clientIp(h({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientIp(h({}))).toBe("unknown");
  });

  it("counts an IPv6 client by its /64, so switching addresses inside it doesn't help", async () => {
    const { clientIp, limitKeyOfIp } = await import("./rate-limit");
    const h = (ip: string) => ({ headers: new Headers({ "cf-connecting-ip": ip }) });
    expect(clientIp(h("2001:db8:0:1::a"))).toBe(clientIp(h("2001:0db8:0000:0001:ffff:1:2:3")));
    expect(clientIp(h("2001:db8:0:1::a"))).toBe("2001:db8:0:1::/64");
    expect(clientIp(h("2001:db8:0:2::a"))).not.toBe(clientIp(h("2001:db8:0:1::a")));
    expect(limitKeyOfIp("::1")).toBe("0:0:0:0::/64");
    expect(limitKeyOfIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(limitKeyOfIp("192.0.2.1")).toBe("192.0.2.1");
    expect(limitKeyOfIp("not:an::ip::")).toBe("not:an::ip::");
  });
});
