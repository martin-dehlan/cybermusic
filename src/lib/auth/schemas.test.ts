import { describe, it, expect } from "vitest";
import { connectWalletSchema } from "./schemas";

describe("connectWalletSchema", () => {
  it("needs a SIWE proof, not a bare address", () => {
    expect(() => connectWalletSchema.parse({ address: "0x" + "a".repeat(40) })).toThrow();
  });

  it("accepts a message and a hex signature", () => {
    expect(() =>
      connectWalletSchema.parse({ message: "example.com wants you to sign in", signature: "0x" + "ab".repeat(65) })
    ).not.toThrow();
  });

  it("rejects a non-hex signature", () => {
    expect(() => connectWalletSchema.parse({ message: "m", signature: "not-hex" })).toThrow();
  });
});
