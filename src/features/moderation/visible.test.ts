import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const APP = path.join(process.cwd(), "src/app");
/** Deleting a song also deletes the files of its hidden tracks. */
const ALLOWED = { file: "api/songs/[id]/route.ts", sql: "SELECT ipfs_url FROM tracks WHERE song_id = ?" };

/** Reads of the base tables in one file, also when the table name is on the next line. */
function directReads(file: string, source: string): string[] {
  const code = file === ALLOWED.file ? source.replace(ALLOWED.sql, "") : source;
  return [...code.matchAll(/\b(DELETE\s+)?(?:FROM|JOIN)\s+(?:songs|tracks|comments)\b/gi)].filter((m) => !m[1]).map((m) => `${file}: ${m[0]}`);
}

/**
 * What an admin took down stays hidden only if the public code reads the visible_* views
 * (202612271110_moderation.sql). A route that reads the tables would show it again.
 */
describe("public code reads the visible_* views (M6.4)", () => {
  it("no query in src/app reads songs, tracks or comments directly", () => {
    const files = fs
      .readdirSync(APP, { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap((f) => directReads(f, fs.readFileSync(path.join(APP, f), "utf8")))).toEqual([]);
  });

  it("the check sees a table name on the next line, and allows the exception in one file only", () => {
    expect(directReads("a.ts", "SELECT * FROM\n  songs")).toHaveLength(1);
    expect(directReads("a.ts", ALLOWED.sql)).toHaveLength(1);
    expect(directReads(ALLOWED.file, ALLOWED.sql)).toEqual([]);
    expect(directReads("a.ts", "DELETE FROM songs; SELECT * FROM visible_songs")).toEqual([]);
  });
});
