import fs from "node:fs";
import path from "node:path";

/** The part of a better-sqlite3 Database the runner needs. */
type SqliteLike = Pick<import("better-sqlite3").Database, "exec" | "prepare" | "transaction">;

export const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

/** Migration files in apply order: `<YYYYMMDDHHMM>_<name>.sql`, sorted by name. */
export function migrationFiles(dir = MIGRATIONS_DIR): string[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

/**
 * Apply pending migrations to a local SQLite database (dev, tests, e2e). Applied files are
 * recorded in `d1_migrations`, the table `wrangler d1 migrations apply` uses on D1, so both
 * sides read the same history. Each file runs in a transaction with its record.
 */
export function migrateSqlite(sqlite: SqliteLike, dir = MIGRATIONS_DIR): string[] {
  const hasTracking = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'")
    .all().length;
  if (!hasTracking) {
    const hasTables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'")
      .all().length;
    if (hasTables) {
      throw new Error(
        "[db] This local database predates migration tracking (no d1_migrations table). " +
          "Delete db/cybermusic.sqlite (local dev data only) and restart."
      );
    }
    sqlite.exec(
      "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)"
    );
  }

  const applied = new Set(
    (sqlite.prepare("SELECT name FROM d1_migrations").all() as { name: string }[]).map((r) => r.name)
  );
  const pending = migrationFiles(dir).filter((f) => !applied.has(f));
  const apply = sqlite.transaction((file: string) => {
    // Re-check under the IMMEDIATE lock: another process may have applied it meanwhile.
    if (sqlite.prepare("SELECT 1 FROM d1_migrations WHERE name = ?").get(file)) return;
    sqlite.exec(fs.readFileSync(path.join(dir, file), "utf-8"));
    sqlite.prepare("INSERT INTO d1_migrations (name) VALUES (?)").run(file);
  });
  // IMMEDIATE: a second process opening the same file waits instead of applying twice.
  for (const file of pending) apply.immediate(file);
  return pending;
}
