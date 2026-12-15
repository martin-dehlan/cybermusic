#!/usr/bin/env node
// Smoke check for #96 and #10: starting a GitHub or Google sign-in must redirect to the provider
// with a real client_id, and Google must be given this deployment's callback as redirect_uri.
//   node scripts/smoke-oauth.mjs https://cybermusic-preview.cyb4rmusicclub.workers.dev
// Prints the client_id only as "set" / the bad value ("undefined", empty); never the id itself.
// Exit 0 ok, 1 broken, 2 usage or the deployment could not be reached.

const PROVIDERS = [
  { id: "github", name: "GitHub", host: "github.com" },
  { id: "google", name: "Google", host: "accounts.google.com", checkRedirectUri: true },
];

const base = process.argv[2];
if (!base || !/^https?:\/\//.test(base)) {
  console.error("Usage: node scripts/smoke-oauth.mjs <base url>");
  process.exit(2);
}
const url = (p) => new URL(p, base).toString();

/** What is wrong with one provider's sign-in redirect, or null when it is fine. */
async function findProblem({ id, name, host, checkRedirectUri }, configured) {
  if (!configured?.[id]) {
    return `${name} sign-in is not configured on this deployment (no '${id}' in /api/auth/providers).`;
  }

  const csrfRes = await fetch(url("/api/auth/csrf"));
  const { csrfToken } = await csrfRes.json();
  const cookie = csrfRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const res = await fetch(url(`/api/auth/signin/${id}`), {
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
    return `Expected a redirect to ${name}, got ${res.status} ${location ? "to a non-URL" : "without Location"}.`;
  }
  const clientId = target.searchParams.get("client_id");
  if (target.hostname !== host || !clientId || clientId === "undefined") {
    const shown = clientId === null ? "missing" : JSON.stringify(clientId === "undefined" ? clientId : clientId ? "set" : "");
    return `Broken ${name} redirect: host ${target.hostname}, client_id ${shown}.`;
  }
  const redirectUri = target.searchParams.get("redirect_uri");
  if (checkRedirectUri && redirectUri !== url(`/api/auth/callback/${id}`)) {
    return `Broken ${name} redirect: redirect_uri is ${redirectUri ?? "missing"}.`;
  }
  return null;
}

async function main() {
  const configured = await (await fetch(url("/api/auth/providers"))).json();
  let broken = false;
  for (const provider of PROVIDERS) {
    const problem = await findProblem(provider, configured);
    if (problem) {
      console.error(problem);
      broken = true;
    } else {
      console.log(`ok: ${provider.name} sign-in redirects to ${provider.host} with client_id set`);
    }
  }
  if (broken) process.exit(1);
}

await main().catch((err) => {
  // Network error or a non-JSON answer (e.g. a 5xx page): the check could not run.
  console.error(`Could not check ${base}: ${err?.message ?? err}`);
  process.exit(2);
});
