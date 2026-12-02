import { encode } from "next-auth/jwt";

/**
 * Test-only Auth.js secret. playwright.config.ts gives it to the e2e dev server, so the
 * session cookies minted here are valid there and nowhere else.
 */
export const E2E_AUTH_SECRET = "e2e-only-auth-secret-not-used-outside-playwright";

const COOKIE = "authjs.session-token"; // http://localhost: no __Secure- prefix

/** Request headers carrying a real Auth.js session for `userId` (the way a browser would). */
export async function sessionHeaders(
  userId: string,
  extra: Record<string, string> = {}
): Promise<Record<string, string>> {
  const token = await encode({
    token: { sub: userId, userId, name: "E2E" },
    secret: E2E_AUTH_SECRET,
    salt: COOKIE,
  });
  return { cookie: `${COOKIE}=${token}`, ...extra };
}
