import { describe, it, expect, vi } from "vitest";
import { rateLimit } from "./rate-limit";
import { HttpError } from "./api-error";

function makeReq(ip: string): Parameters<typeof rateLimit>[0] {
  return {
    headers: new Headers({ "x-forwarded-for": ip }),
  } as unknown as Parameters<typeof rateLimit>[0];
}

describe("rateLimit (in-memory fallback)", () => {
  it("allows up to limit within window", async () => {
    const req = makeReq("10.0.0.1");
    for (let i = 0; i < 3; i++) {
      await expect(
        rateLimit(req, { limit: 3, windowMs: 1000, scope: "test-ok" })
      ).resolves.toBeUndefined();
    }
  });

  it("throws 429 when limit exceeded", async () => {
    const req = makeReq("10.0.0.2");
    for (let i = 0; i < 3; i++) {
      await rateLimit(req, { limit: 3, windowMs: 10_000, scope: "test-over" });
    }
    let err: unknown;
    try {
      await rateLimit(req, { limit: 3, windowMs: 10_000, scope: "test-over" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(429);
  });

  it("resets after window elapses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    const req = makeReq("10.0.0.3");
    await rateLimit(req, { limit: 1, windowMs: 500, scope: "test-reset" });
    await expect(
      rateLimit(req, { limit: 1, windowMs: 500, scope: "test-reset" })
    ).rejects.toBeInstanceOf(HttpError);

    vi.advanceTimersByTime(600);
    await expect(
      rateLimit(req, { limit: 1, windowMs: 500, scope: "test-reset" })
    ).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it("isolates different IPs", async () => {
    const reqA = makeReq("10.0.0.4");
    const reqB = makeReq("10.0.0.5");
    await rateLimit(reqA, { limit: 1, windowMs: 10_000, scope: "test-ips" });
    await expect(
      rateLimit(reqB, { limit: 1, windowMs: 10_000, scope: "test-ips" })
    ).resolves.toBeUndefined();
  });

  it("isolates different scopes", async () => {
    const req = makeReq("10.0.0.6");
    await rateLimit(req, { limit: 1, windowMs: 10_000, scope: "scope-a" });
    await expect(
      rateLimit(req, { limit: 1, windowMs: 10_000, scope: "scope-b" })
    ).resolves.toBeUndefined();
  });
});

describe("rateLimit with a plain Request (Auth.js authorize)", () => {
  it("limits by client key like a NextRequest", async () => {
    const { rateLimit } = await import("./rate-limit");
    const req = new Request("http://localhost/api/auth/callback/siwe", {
      headers: { "x-forwarded-for": "203.0.113.77" },
    });
    for (let i = 0; i < 3; i++) await rateLimit(req, { limit: 3, windowMs: 60_000, scope: "plain-request-test" });
    await expect(rateLimit(req, { limit: 3, windowMs: 60_000, scope: "plain-request-test" })).rejects.toMatchObject({ status: 429 });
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
