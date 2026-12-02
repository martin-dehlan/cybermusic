import { describe, it, expect } from "vitest";
import { instrumentSchema, ipfsUrl } from "./schemas";

describe("shared schemas", () => {
  it("accepts gateway and ipfs:// URLs, rejects others", () => {
    expect(() => ipfsUrl.parse("https://gateway.pinata.cloud/ipfs/QmX")).not.toThrow();
    expect(() => ipfsUrl.parse("ipfs://bafy")).not.toThrow();
    expect(() => ipfsUrl.parse("https://example.com/file.mp3")).toThrow();
  });

  it("knows the instruments", () => {
    expect(instrumentSchema.parse("Bass")).toBe("Bass");
    expect(() => instrumentSchema.parse("Kazoo")).toThrow();
  });
});
