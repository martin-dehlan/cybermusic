/** The Auth.js secret, also the key of the email-code HMAC. Missing = misconfigured: fail. */
export function authSecret(env: Record<string, string | undefined> = process.env): string {
  const s = env.NEXTAUTH_SECRET || env.AUTH_SECRET;
  if (!s) throw new Error("[auth] NEXTAUTH_SECRET is not set");
  return s;
}
