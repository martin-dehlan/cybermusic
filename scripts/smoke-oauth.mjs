#!/usr/bin/env node
// Smoke check for #96: starting a GitHub sign-in must redirect to GitHub with a real client_id.
//   node scripts/smoke-oauth.mjs https://cybermusic-preview.cyb4rmusicclub.workers.dev
// Prints the client_id only as "set" / the bad value ("undefined", empty); never the id itself.
// Exit 0 ok, 1 broken, 2 usage or the deployment could not be reached.

const base = process.argv[2];
if (!base || !/^https?:\/\//.test(base)) {
  console.error("Usage: node scripts/smoke-oauth.mjs <base url>");
  process.exit(2);
}
const url = (p) => new URL(p, base).toString();
async function main() {
  const providers = await (await fetch(url("/api/auth/providers"))).json();
  if (!providers?.github) {
    console.error("GitHub sign-in is not configured on this deployment (no 'github' in /api/auth/providers).");
    process.exit(1);
  }

  const csrfRes = await fetch(url("/api/auth/csrf"));
  const { csrfToken } = await csrfRes.json();
  const cookie = csrfRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const res = await fetch(url("/api/auth/signin/github"), {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie },
    body: new URLSearchParams({ csrfToken, callbackUrl: url("/main") }),
  });
  const location = res.headers.get("location") ?? "";
  let target;
  try {
    target = new URL(location);
  } catch {
    console.error(`Expected a redirect to GitHub, got ${res.status} ${location ? "to a non-URL" : "without Location"}.`);
    process.exit(1);
  }
  const clientId = target.searchParams.get("client_id");
  if (target.hostname !== "github.com" || !clientId || clientId === "undefined") {
    console.error(`Broken GitHub redirect: host ${target.hostname}, client_id ${clientId === null ? "missing" : JSON.stringify(clientId === "undefined" ? clientId : clientId ? "set" : "")}.`);
    process.exit(1);
  }
  console.log("ok: GitHub sign-in redirects to github.com with client_id set");
}

await main().catch((err) => {
  // Network error or a non-JSON answer (e.g. a 5xx page): the check could not run.
  console.error(`Could not check ${base}: ${err?.message ?? err}`);
  process.exit(2);
});
