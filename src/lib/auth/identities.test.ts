import { describe, it, expect, beforeEach } from "vitest";
import type { Db } from "@/lib/db";
import { memoryDb } from "@/lib/testing/memory-db";
import { hasNonWalletSignIn, resolveOAuthUser, resolveWalletUser } from "./identities";

describe("resolveOAuthUser", () => {
  let db: Db;
  beforeEach(() => {
    db = memoryDb();
  });

  it("creates one user per provider account and returns the same id on every login", async () => {
    const first = await resolveOAuthUser(db, "github", "12345", "Ada");
    const again = await resolveOAuthUser(db, "github", "12345", "Ada");
    expect(again).toBe(first);
    expect(await db.first("SELECT id, name, auth_provider FROM users WHERE id = ?", first)).toEqual({
      id: first,
      name: "Ada",
      auth_provider: "github",
    });
  });

  it("holds the provider's name to the profile form's rules", async () => {
    const nameFor = async (sub: string, name: string) => {
      const id = await resolveOAuthUser(db, "google", sub, name);
      return (await db.first<{ name: string | null }>("SELECT name FROM users WHERE id = ?", id))!.name;
    };
    expect(await nameFor("1", "  Ada\u202e Love\u200blace\n ")).toBe("Ada Lovelace");
    expect(await nameFor("2", "a".repeat(60))).toBe("a".repeat(40));
    expect(await nameFor("3", "a".repeat(39) + "\u{1f3b5}")).toBe("a".repeat(39));
    expect(await nameFor("4", " \u200b ")).toBeNull();
  });

  it("gives the user a real row, so writes with foreign keys work", async () => {
    const id = await resolveOAuthUser(db, "github", "777", null);
    await expect(
      db.run("INSERT INTO songs (name, duration, bpm, image, creator_id) VALUES ('s', 60, 120, 'i', ?)", id)
    ).resolves.toMatchObject({ changes: 1 });
  });

  it("keeps providers apart: the same account id on another provider is another user", async () => {
    const gh = await resolveOAuthUser(db, "github", "42", "A");
    const google = await resolveOAuthUser(db, "google", "42", "A");
    expect(google).not.toBe(gh);
  });

  it("survives two first logins at once", async () => {
    const ids = await Promise.all([1, 2, 3].map(() => resolveOAuthUser(db, "github", "race", "R")));
    expect(new Set(ids).size).toBe(1);
  });
});

describe("resolveWalletUser", () => {
  it("creates the wallet user once", async () => {
    const db = memoryDb();
    const a = await resolveWalletUser(db, "0xabc");
    const b = await resolveWalletUser(db, "0xabc");
    expect(b.id).toBe(a.id);
  });
});

describe("hasNonWalletSignIn", () => {
  it("is false for a wallet-only account and true once it has an OAuth identity", async () => {
    const db = memoryDb();
    const wallet = await resolveWalletUser(db, "0x00000000000000000000000000000000000000aa");
    expect(await hasNonWalletSignIn(db, wallet.id)).toBe(false);

    const oauth = await resolveOAuthUser(db, "github", "42", "Ada");
    expect(await hasNonWalletSignIn(db, oauth)).toBe(true);
  });
});
