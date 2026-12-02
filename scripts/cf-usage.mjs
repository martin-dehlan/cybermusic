#!/usr/bin/env node
// Read-only report of this Cloudflare account's daily usage against the Free limits, which are
// per ACCOUNT and shared with chainship (owner decision, #1). Never writes anything.
// Usage: set -a; . ./.env.tools; set +a; node scripts/cf-usage.mjs [days=7]
// Needs CLOUDFLARE_API_TOKEN (Account Analytics read) and CLOUDFLARE_ACCOUNT_ID. Prints no secrets.

const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) {
  console.error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (see .env.tools).");
  process.exit(2);
}
const days = Number(process.argv[2] ?? 7);
if (!Number.isInteger(days) || days < 1 || days > 31) {
  console.error("days must be an integer from 1 to 31");
  process.exit(2);
}
const end = new Date();
const start = new Date(end.getTime() - days * 86400_000);
const d = (x) => x.toISOString().slice(0, 10);

// Free limits per account, checked against the live docs on 2026-12-02 (docs/free-tier.md).
const LIMITS = { workerRequests: 100_000, d1RowsRead: 5_000_000, d1RowsWritten: 100_000 };
const ALERT_AT = 0.8;

const query = `query($acc: String!, $s: Date!, $e: Date!) { viewer { accounts(filter: { accountTag: $acc }) {
  workers: workersInvocationsAdaptive(limit: 1000, filter: { date_geq: $s, date_leq: $e }) {
    sum { requests errors } quantiles { cpuTimeP50 cpuTimeP99 } dimensions { date scriptName status } }
  d1: d1AnalyticsAdaptiveGroups(limit: 1000, filter: { date_geq: $s, date_leq: $e }) {
    sum { rowsRead rowsWritten } dimensions { date databaseId } }
} } }`;

const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query, variables: { acc: account, s: d(start), e: d(end) } }),
});
if (!res.ok) {
  console.error(`Cloudflare API HTTP ${res.status}`);
  process.exit(1);
}
const json = await res.json();
if (json.errors?.length || !json.data) {
  console.error("GraphQL errors:", (json.errors ?? []).map((e) => e.message).join("; ") || "no data");
  process.exit(1);
}
const acc = json.data.viewer.accounts[0] ?? { workers: [], d1: [] };

const byDay = new Map();
const day = (k) =>
  byDay.get(k) ?? byDay.set(k, { requests: 0, errors: 0, cpuKilled: 0, rowsRead: 0, rowsWritten: 0, scripts: new Map() }).get(k);
for (const r of acc.workers) {
  const x = day(r.dimensions.date);
  x.requests += r.sum.requests;
  x.errors += r.sum.errors;
  // "exceededResources" = killed for CPU or memory (Error 1102): the fallback trigger in docs/free-tier.md.
  const killed = r.dimensions.status === "exceededResources" ? r.sum.requests : 0;
  x.cpuKilled += killed;
  const s = x.scripts.get(r.dimensions.scriptName) ?? { req: 0, killed: 0, p50: 0, p99: 0 };
  s.req += r.sum.requests;
  s.killed += killed;
  s.p50 = Math.max(s.p50, r.quantiles.cpuTimeP50 / 1000); // CPU quantiles are in microseconds
  s.p99 = Math.max(s.p99, r.quantiles.cpuTimeP99 / 1000);
  x.scripts.set(r.dimensions.scriptName, s);
}
for (const r of acc.d1) {
  const x = day(r.dimensions.date);
  x.rowsRead += r.sum.rowsRead;
  x.rowsWritten += r.sum.rowsWritten;
}

const pct = (v, l) => `${((v / l) * 100).toFixed(2)}%`;
let alert = false;
for (const [date, x] of [...byDay].sort()) {
  const over = [
    x.requests / LIMITS.workerRequests,
    x.rowsRead / LIMITS.d1RowsRead,
    x.rowsWritten / LIMITS.d1RowsWritten,
  ].some((r) => r >= ALERT_AT);
  alert ||= over;
  console.log(
    `${date}  requests ${x.requests} (${pct(x.requests, LIMITS.workerRequests)}), errors ${x.errors}, exceeded resources ${x.cpuKilled}, ` +
      `D1 read ${x.rowsRead} (${pct(x.rowsRead, LIMITS.d1RowsRead)}), written ${x.rowsWritten} (${pct(x.rowsWritten, LIMITS.d1RowsWritten)})${over ? "  <-- over 80%" : ""}`
  );
  for (const [name, s] of x.scripts)
    console.log(`    ${name}: ${s.req} req, ${s.killed} exceeded resources, cpu p50 <= ${s.p50.toFixed(1)} ms, p99 <= ${s.p99.toFixed(1)} ms`);
}
process.exit(alert ? 3 : 0);
