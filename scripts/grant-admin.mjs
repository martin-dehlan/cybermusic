#!/usr/bin/env node
// Grant (or revoke) the admin role for one account. The id is an argument, so no account id
// is committed to git (#13). There is deliberately no production target yet.
//
// Usage:
//   node scripts/grant-admin.mjs <user id> --target local            # db/cybermusic.sqlite (or CYBERMUSIC_DB_PATH)
//   set -a; . ./.env.tools; set +a
//   node scripts/grant-admin.mjs <user id> --target preview          # D1 cybermusic-preview (remote)
//   ... add --revoke to remove the role, --dry-run to print the SQL only.
// Prints no secrets. Exits 1 if the account does not exist.

import { spawnSync } from "node:child_process";
import path from "node:path";

const D1_BY_TARGET = { preview: "cybermusic-preview" };

function usage(msg) {
  if (msg) console.error(msg);
  console.error("Usage: node scripts/grant-admin.mjs <user id> --target local|preview [--revoke] [--dry-run]");
  process.exit(2);
}

const args = process.argv.slice(2);
const userId = args[0];
const target = args[args.indexOf("--target") + 1];
const revoke = args.includes("--revoke");
const dryRun = args.includes("--dry-run");

if (!userId || userId.startsWith("--")) usage("Missing user id.");
// Ids are UUIDs (or test ids); this also makes the id safe to put inside the SQL string below,
// because `wrangler d1 execute --command` takes no bind parameters.
if (!/^[A-Za-z0-9-]{1,64}$/.test(userId)) usage("User id may only contain letters, digits and '-'.");
if (!args.includes("--target") || !(target === "local" || target in D1_BY_TARGET)) {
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
  const db = new Database(dbPath);
  try {
    db.prepare("UPDATE users SET is_admin = ? WHERE id = ?").run(flag, userId);
    row = db.prepare("SELECT id, is_admin FROM users WHERE id = ?").get(userId);
  } finally {
    db.close();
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
