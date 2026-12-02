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
