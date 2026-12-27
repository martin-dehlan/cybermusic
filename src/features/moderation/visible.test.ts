import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * What an admin took down stays hidden only if the public code reads the visible_* views
 * (202612271110_moderation.sql). A route that reads the tables would show it again.
 */
describe("public code reads the visible_* views (M6.4)", () => {
  const files = fs
    .readdirSync(path.join(process.cwd(), "src/app"), { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f));

  it("no query in src/app reads songs, tracks or comments directly", () => {
    const offenders = files.flatMap((f) =>
      fs
        .readFileSync(path.join(process.cwd(), "src/app", f), "utf8")
        .split("\n")
        // Deleting a song takes the rows and files of its hidden tracks too.
        .filter((l) => !/DELETE FROM|SELECT ipfs_url FROM tracks WHERE song_id = \?/.test(l))
        .filter((l) => /\b(FROM|JOIN)\s+(songs|tracks|comments)\b/i.test(l))
        .map((l) => `${f}: ${l.trim()}`)
    );
    expect(files.length).toBeGreaterThan(20);
    expect(offenders).toEqual([]);
  });
});
