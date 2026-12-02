import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { BatchStatement, Db } from "../db";

/** In-memory SQLite Db with all migrations applied; same contract as the real adapters. Tests only. */
export function memoryDb(): Db {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  const dir = path.join(process.cwd(), "db", "migrations");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(fs.readFileSync(path.join(dir, file), "utf-8"));
  }
  return {
    async first<T>(sql: string, ...p: unknown[]) {
      return sqlite.prepare(sql).get(...p) as T | undefined;
    },
    async all<T>(sql: string, ...p: unknown[]) {
      return sqlite.prepare(sql).all(...p) as T[];
    },
    async run(sql, ...p) {
      const r = sqlite.prepare(sql).run(...p);
      return { lastInsertId: Number(r.lastInsertRowid), changes: r.changes };
    },
    async batch(stmts: BatchStatement[]) {
      // All or nothing, like D1 batch.
      return sqlite.transaction((list: BatchStatement[]) =>
        list.map((s) => {
          const r = sqlite.prepare(s.sql).run(...(s.params ?? []));
          return { lastInsertId: Number(r.lastInsertRowid), changes: r.changes };
        })
      )(stmts);
    },
  };
}
