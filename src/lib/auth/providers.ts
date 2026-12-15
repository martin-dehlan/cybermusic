import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";

type Env = Record<string, string | undefined>;

/**
 * GitHub login only when both values are set. Without them Auth.js would send users to GitHub
 * with client_id=undefined (a GitHub 404, #96); the login page hides the button instead.
 */
export function githubProvider(env: Env = process.env) {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return [];
  return [GitHub({ clientId, clientSecret })];
}

/**
 * Google login (#10), under the same rule: both values or no button. No `email` scope, because
 * the address is never used (accounts are keyed by Google's `sub`). `select_account` lets
 * someone with several Google accounts choose, also after signing out here.
 */
export function googleProvider(env: Env = process.env) {
  const clientId = env.AUTH_GOOGLE_ID?.trim();
  const clientSecret = env.AUTH_GOOGLE_SECRET?.trim();
  if (!clientId || !clientSecret) return [];
  return [
    Google({
      clientId,
      clientSecret,
      authorization: { params: { scope: "openid profile", prompt: "select_account" } },
    }),
  ];
}
