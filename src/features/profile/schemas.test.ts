import { describe, it, expect } from "vitest";
import { BIO_MAX, NAME_MAX, profileUpdateSchema } from "./schemas";

const parse = (v: unknown) => profileUpdateSchema.safeParse(v);

describe("profileUpdateSchema", () => {
  it("accepts a partial update and trims", () => {
    expect(parse({ name: "  Ada  " }).data).toEqual({ name: "Ada" });
    expect(parse({ avatar: "Piano" }).data).toEqual({ avatar: "Piano" });
  });

  it("turns empty strings into null (clears the field) and allows clearing the avatar", () => {
    expect(parse({ name: "   ", bio: "" }).data).toEqual({ name: null, bio: null });
    expect(parse({ avatar: null }).data).toEqual({ avatar: null });
  });

  it("enforces lengths", () => {
    expect(parse({ name: "a".repeat(NAME_MAX) }).success).toBe(true);
    expect(parse({ name: "a".repeat(NAME_MAX + 1) }).success).toBe(false);
    expect(parse({ bio: "b".repeat(BIO_MAX + 1) }).success).toBe(false);
  });

  it("allows line breaks in a bio but no other control characters", () => {
    expect(parse({ bio: "line one\nline two" }).success).toBe(true);
    expect(parse({ bio: "bell\u0007" }).success).toBe(false);
    expect(parse({ name: "two\nlines" }).success).toBe(false);
    expect(parse({ name: "evil\u202Etxt.exe" }).success).toBe(false);
    expect(parse({ name: "\u200B\u200B" }).success).toBe(false);
    expect(parse({ name: "a\u200Fb" }).success).toBe(false);
    expect(parse({ bio: "zero\uFEFFwidth" }).success).toBe(false);
  });

  it("only accepts instrument avatars", () => {
    expect(parse({ avatar: "Kazoo" }).success).toBe(false);
    expect(parse({ avatar: "https://example.com/x.png" }).success).toBe(false);
  });

  it("refuses unknown fields (no id, no is_admin) and empty bodies", () => {
    expect(parse({ name: "x", is_admin: 1 }).success).toBe(false);
    expect(parse({ id: "someone-else", name: "x" }).success).toBe(false);
    expect(parse({}).success).toBe(false);
  });
});
