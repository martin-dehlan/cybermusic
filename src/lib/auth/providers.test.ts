import { describe, it, expect } from "vitest";
import { githubProvider, googleProvider } from "./providers";

describe("githubProvider (#96)", () => {
  it("is off unless both values are set", () => {
    expect(githubProvider({})).toEqual([]);
    expect(githubProvider({ GITHUB_CLIENT_ID: "id" })).toEqual([]);
    expect(githubProvider({ GITHUB_CLIENT_SECRET: "secret" })).toEqual([]);
    expect(githubProvider({ GITHUB_CLIENT_ID: "  ", GITHUB_CLIENT_SECRET: "secret" })).toEqual([]);
  });

  it("is on with both, using the given client id", () => {
    const [p] = githubProvider({ GITHUB_CLIENT_ID: " id-123 ", GITHUB_CLIENT_SECRET: "secret" });
    expect(p.id).toBe("github");
    expect((p as { options?: { clientId?: string } }).options?.clientId).toBe("id-123");
  });
});

describe("googleProvider (#10)", () => {
  it("is off unless both values are set", () => {
    expect(googleProvider({})).toEqual([]);
    expect(googleProvider({ AUTH_GOOGLE_ID: "id" })).toEqual([]);
    expect(googleProvider({ AUTH_GOOGLE_SECRET: "secret" })).toEqual([]);
    expect(googleProvider({ AUTH_GOOGLE_ID: "  ", AUTH_GOOGLE_SECRET: "secret" })).toEqual([]);
  });

  it("is on with both, using the given client id", () => {
    const [p] = googleProvider({ AUTH_GOOGLE_ID: " id-123 ", AUTH_GOOGLE_SECRET: "secret" });
    expect(p.id).toBe("google");
    const { options } = p as { options?: { clientId?: string; authorization?: unknown } };
    expect(options?.clientId).toBe("id-123");
    // No email scope: docs/architecture.md promises the address is not requested.
    expect(options?.authorization).toEqual({ params: { scope: "openid profile", prompt: "select_account" } });
  });
});
