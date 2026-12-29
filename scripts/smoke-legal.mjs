#!/usr/bin/env node
// Smoke check for #45: the legal pages answer, and the Impressum has a name and an address.
//   node scripts/smoke-legal.mjs <base url>             production: a missing Impressum fails
//   node scripts/smoke-legal.mjs <base url> --preview   a missing Impressum is only a warning
// Never prints the name or the address. Exit 0 ok, 1 broken, 2 usage or not reachable.

const [base, flag, ...rest] = process.argv.slice(2);
if (!base || !/^https?:\/\//.test(base) || (flag && flag !== "--preview") || rest.length) {
  console.error("Usage: node scripts/smoke-legal.mjs <base url> [--preview]");
  process.exit(2);
}
const get = (path) => fetch(new URL(path, base), { signal: AbortSignal.timeout(20_000) });

/** What is wrong with the Impressum, or null when it is complete. */
async function impressumProblem() {
  const res = await get("/api/impressum");
  if (res.status === 503) return "IMPRESSUM_NAME or IMPRESSUM_ADDRESS is not set on this deployment.";
  if (!res.ok) return `/api/impressum answered ${res.status}.`;
  const { name, address } = await res.json();
  if (!name || !Array.isArray(address) || address.length === 0) return "/api/impressum has no name or no address.";
  if ([name, ...address].some((line) => /^placeholder/i.test(line))) return "The Impressum shows the placeholder.";
  return null;
}

async function main() {
  let broken = false;
  for (const path of ["/terms", "/privacy", "/impressum"]) {
    const { ok, status } = await get(path);
    if (ok) console.log(`ok: ${path}`);
    else {
      console.error(`${path} answered ${status}.`);
      broken = true;
    }
  }
  const problem = await impressumProblem();
  if (!problem) console.log("ok: the Impressum has a name and an address");
  else if (flag === "--preview") console.warn(`Warning (fails in production): ${problem}`);
  else {
    console.error(problem);
    broken = true;
  }
  if (broken) process.exit(1);
}

await main().catch((err) => {
  console.error(`Could not check ${base}: ${err?.message ?? err}`);
  process.exit(2);
});
