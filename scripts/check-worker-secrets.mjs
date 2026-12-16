#!/usr/bin/env node
// Deploy guard (#96): refuse to deploy a Worker that lacks a secret the app reads at runtime.
// Checks names only (`wrangler secret list`), never values. Needs CLOUDFLARE_API_TOKEN (.env.tools).
//   node scripts/check-worker-secrets.mjs cybermusic-preview
// Exit 0 ok, 1 missing secrets, 2 usage or wrangler failure.

import { spawnSync } from "node:child_process";

// What the Worker reads from secrets (plain values live in `vars` of wrangler.jsonc).
const REQUIRED = [
  "NEXTAUTH_SECRET",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "AUTH_GOOGLE_ID",
  "AUTH_GOOGLE_SECRET",
];

const worker = process.argv[2];
if (!worker || process.argv.length > 3 || !/^[a-z0-9-]+$/.test(worker)) {
  console.error("Usage: node scripts/check-worker-secrets.mjs <worker name>");
  process.exit(2);
}
if (!process.env.CLOUDFLARE_API_TOKEN) {
  console.error("Load .env.tools first (CLOUDFLARE_API_TOKEN).");
  process.exit(2);
}

const res = spawnSync("npx", ["wrangler", "secret", "list", "--name", worker, "--format", "json"], { encoding: "utf8" });
let names;
try {
  names = JSON.parse(res.stdout).map((s) => s.name);
} catch {
  console.error(`Could not list the secrets of ${worker} (wrangler exit ${res.status}).`);
  process.exit(2);
}

const missing = REQUIRED.filter((n) => !names.includes(n));
if (missing.length) {
  console.error(`${worker} is missing secrets: ${missing.join(", ")}.`);
  console.error(`Set each with: npx wrangler secret put <NAME> --name ${worker}   (it prompts for the value)`);
  process.exit(1);
}
// Optional as a group (email sign-in, #61): all or none, else the email option vanishes silently.
const GMAIL = ["GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN"];
const gmailSet = GMAIL.filter((n) => names.includes(n));
if (gmailSet.length && gmailSet.length < GMAIL.length) {
  const gap = GMAIL.filter((n) => !names.includes(n)).join(", ");
  console.error(`${worker}: email sign-in is half configured, missing ${gap}. Set all or none.`);
  process.exit(1);
}
console.log(
  `${worker}: all ${REQUIRED.length} required secrets are set; email sign-in ${gmailSet.length ? "configured" : "off (no GMAIL_* secrets)"}.`
);
