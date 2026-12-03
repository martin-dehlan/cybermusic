#!/usr/bin/env node
// Grant (or revoke) the admin role for one account. The id is an argument, so no account id
// is committed to git (#13). There is deliberately no production target yet.
//
// Usage (from the repo checkout; .env.tools lives in the main checkout, see CLAUDE.md):
//   node scripts/grant-admin.mjs <user id> --target local            # db/cybermusic.sqlite (or CYBERMUSIC_DB_PATH)
//   node --env-file="$(git rev-parse --git-common-dir)/../.env.tools" \
//     scripts/grant-admin.mjs <user id> --target preview             # D1 cybermusic-preview (remote)
//   ... add --revoke to remove the role, --dry-run to print the SQL only.
// Refuses any argument it doesn't know (a mistyped --revoke must not grant). Prints no secrets.
// Exits 1 if the account does not exist, 2 on bad usage.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { parseArgs } from "node:util";

const D1_BY_TARGET = { preview: "cybermusic-preview" };

function usage(msg) {
  if (msg) console.error(msg);
  console.error("Usage: node scripts/grant-admin.mjs <user id> --target local|preview [--revoke] [--dry-run]");
  process.exit(2);
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    strict: true,
    options: {
      target: { type: "string" },
      revoke: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
    },
  });
} catch (err) {
  usage(err.message);
}
const { positionals, values } = parsed;
if (positionals.length !== 1) usage("Give exactly one user id.");
const [userId] = positionals;
const { target, revoke } = values;
const dryRun = values["dry-run"];

// Ids are UUIDs (or test ids); this also makes the id safe to put inside the SQL string below,
// because `wrangler d1 execute --command` takes no bind parameters.
if (!/^[A-Za-z0-9-]{1,64}$/.test(userId)) usage("User id may only contain letters, digits and '-'.");
if (!(target === "local" || Object.hasOwn(D1_BY_TARGET, target ?? ""))) {
  usage("--target must be local or preview (no production target exists yet).");
}

const flag = revoke ? 0 : 1;
const update = `UPDATE users SET is_admin = ${flag} WHERE id = '${userId}'`;
const select = `SELECT id, is_admin FROM users WHERE id = '${userId}'`;

if (dryRun) {
  console.log(`[dry-run] ${target}: ${update}; ${select}`);
  process.exit(0);
}

let row;
if (target === "local") {
  const { default: Database } = await import("better-sqlite3");
  const dbPath = process.env.CYBERMUSIC_DB_PATH ?? path.join(process.cwd(), "db", "cybermusic.sqlite");
  let db;
  try {
    db = new Database(dbPath, { fileMustExist: true });
    db.prepare("UPDATE users SET is_admin = ? WHERE id = ?").run(flag, userId);
    row = db.prepare("SELECT id, is_admin FROM users WHERE id = ?").get(userId);
  } catch (err) {
    console.error(`Local database ${dbPath}: ${err.message}. Start \`npm run dev\` once to create it and apply migrations.`);
    process.exit(1);
  } finally {
    db?.close();
  }
} else {
  if (!process.env.CLOUDFLARE_API_TOKEN) usage("Load .env.tools first (CLOUDFLARE_API_TOKEN).");
  const res = spawnSync(
    "npx",
    ["wrangler", "d1", "execute", D1_BY_TARGET[target], "--remote", "--json", "--command", `${update}; ${select}`],
    { encoding: "utf8" }
  );
  if (res.status !== 0) {
    console.error("wrangler failed:", (res.stderr || res.stdout).split("\n").slice(-5).join("\n"));
    process.exit(1);
  }
  const results = JSON.parse(res.stdout);
  row = results.at(-1)?.results?.[0];
}

if (!row) {
  console.error(`No account with id ${userId} on ${target}; nothing changed.`);
  process.exit(1);
}
console.log(`${target}: ${row.id} is_admin = ${row.is_admin}`);
