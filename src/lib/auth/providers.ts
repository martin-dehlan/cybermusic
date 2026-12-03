import GitHub from "next-auth/providers/github";

/**
 * GitHub login only when both values are set. Without them Auth.js would send users to GitHub
 * with client_id=undefined (a GitHub 404, #96); the login page hides the button instead.
 */
export function githubProvider(env: Record<string, string | undefined> = process.env) {
  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return [];
  return [GitHub({ clientId, clientSecret })];
}
