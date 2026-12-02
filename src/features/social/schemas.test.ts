import { describe, it, expect } from "vitest";
import { createCommentSchema } from "./schemas";

describe("createCommentSchema", () => {
  it("caps at 1000 chars", () => {
    expect(() =>
      createCommentSchema.parse({ body: "a".repeat(1001) })
    ).toThrow();
  });

  it("rejects whitespace-only", () => {
    expect(() => createCommentSchema.parse({ body: "   " })).toThrow();
  });
});
