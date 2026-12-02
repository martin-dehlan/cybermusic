import { describe, it, expect } from "vitest";
import Database from "better-sqlite3";
import { migrateSqlite, migrationFiles } from "./migrate-sqlite";

describe("migrateSqlite", () => {
  it("applies every migration once, in name order, and records it in d1_migrations", () => {
    const db = new Database(":memory:");
    const applied = migrateSqlite(db);
    expect(applied).toEqual(migrationFiles());
    expect(applied).toEqual([...applied].sort());
    const rows = db.prepare("SELECT name FROM d1_migrations ORDER BY id").all() as { name: string }[];
    expect(rows.map((r) => r.name)).toEqual(applied);
    expect(migrateSqlite(db)).toEqual([]);
  });

  it("names every file <YYYYMMDDHHMM>_<name>.sql so parallel lanes never collide on numbers", () => {
    for (const f of migrationFiles()) expect(f).toMatch(/^\d{12}_[a-z0-9_]+\.sql$/);
  });

  it("refuses a local database from before migration tracking, with a clear fix", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
    expect(() => migrateSqlite(db)).toThrow(/Delete db\/cybermusic\.sqlite/);
  });
});

describe("migrateSqlite with a failing file", () => {
  it("rolls the failing file back and keeps the good ones recorded", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "migrations-"));
    fs.writeFileSync(path.join(dir, "202601010000_good.sql"), "CREATE TABLE a (id INTEGER);");
    fs.writeFileSync(path.join(dir, "202601010001_bad.sql"), "CREATE TABLE b (id INTEGER); INSERT INTO nope VALUES (1);");
    try {
      const db = new Database(":memory:");
      expect(() => migrateSqlite(db, dir)).toThrow();
      const rows = db.prepare("SELECT name FROM d1_migrations").all() as { name: string }[];
      expect(rows.map((r) => r.name)).toEqual(["202601010000_good.sql"]);
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'b'").all();
      expect(tables).toHaveLength(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
