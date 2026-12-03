import { describe, it, expect } from "vitest";
import { githubProvider } from "./providers";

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
