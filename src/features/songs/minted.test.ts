import { describe, it, expect } from "vitest";
import { mayBeMinted } from "./minted";

describe("mayBeMinted", () => {
  it("is true once metadata exists or the mint was reported", () => {
    expect(mayBeMinted("minted", null)).toBe(true);
    expect(mayBeMinted("meta", null)).toBe(true);
    expect(mayBeMinted("open", "https://gateway.example/ipfs/bafy")).toBe(true);
  });
  it("is false before the metadata step", () => {
    for (const s of ["draft", "open", "uploaded"]) expect(mayBeMinted(s, null)).toBe(false);
    expect(mayBeMinted("uploaded", undefined)).toBe(false);
  });
});
