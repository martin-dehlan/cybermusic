import { describe, it, expect, beforeEach } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import { getPublicProfile, updateProfile } from "./profile";

let db: Db;
beforeEach(async () => {
  db = memoryDb();
  await db.run("INSERT INTO users (id, name, email, auth_provider) VALUES ('u1', 'Ada', 'ada@example.com', 'github'), ('u2', 'Bob', NULL, 'siwe')");
});

describe("profile", () => {
  it("public profile has no email and no sign-in method", async () => {
    const p = await getPublicProfile(db, "u1");
    expect(p).toMatchObject({ id: "u1", name: "Ada", bio: null, avatar: null });
    expect(Object.keys(p!)).not.toContain("email");
    expect(Object.keys(p!)).not.toContain("authProvider");
    expect(await getPublicProfile(db, "nope")).toBeNull();
  });

  it("updates only the given fields of the given user", async () => {
    expect(await updateProfile(db, "u1", { bio: "Plays bass", avatar: "Bass" })).toBe(true);
    expect(await getPublicProfile(db, "u1")).toMatchObject({ name: "Ada", bio: "Plays bass", avatar: "Bass" });
    expect(await getPublicProfile(db, "u2")).toMatchObject({ name: "Bob", bio: null, avatar: null });
  });

  it("clears fields with null", async () => {
    await updateProfile(db, "u1", { bio: "x", avatar: "Harp" });
    await updateProfile(db, "u1", { name: null, bio: null, avatar: null });
    expect(await getPublicProfile(db, "u1")).toMatchObject({ name: null, bio: null, avatar: null });
  });

  it("reports a missing user", async () => {
    expect(await updateProfile(db, "gone", { name: "x" })).toBe(false);
  });
});
