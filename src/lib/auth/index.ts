import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { getDb, type Db } from "@/lib/db";
import { githubProvider, googleProvider } from "./providers";
import { siweProofSchema } from "./schemas";
import { expectedSiweSite, verifySiweProof } from "./siwe";
import { HttpError } from "@/lib/api-error";
import { rateLimit } from "@/lib/rate-limit";
import { resolveOAuthUser, resolveWalletUser } from "./identities";
import { isCodeFormat, normalizeEmail, verifyCode } from "./email-code";
import { authSecret } from "./secret";
import { canSendMail } from "@/lib/mail";
import { SESSION_MAX_AGE_S, createSession, keepsToken, revokeSession, sessionState } from "./sessions";

/** What the session shows about the user, read from the database: wallet and display name. */
async function shownFields(db: Db, userId: string): Promise<{ address?: string; name: string | null }> {
  const row = await db.first<{ address: string | null; name: string | null }>(
    "SELECT address, name FROM users WHERE id = ?",
    userId
  );
  // name null = no display name: the UI falls back to the wallet address.
  return { address: row?.address ?? undefined, name: row?.name ?? null };
}

/** authorize() can only refuse. Over the limit is normal; a limiter that doesn't work must show in the logs. */
function logLimiterFailure(err: unknown): void {
  if (!(err instanceof HttpError)) console.error("[auth] rate limit failed", err);
}

// A function, not an object: the config (and so the provider list) is built per request from
// the environment the Worker has then, not from whatever process.env held at module load.
export const { handlers, signIn, signOut, auth } = NextAuth(() => ({
  providers: [
    ...googleProvider(),
    ...githubProvider(),
    Credentials({
      id: "siwe",
      name: "Ethereum",
      credentials: {
        message: { type: "text" },
        signature: { type: "text" },
      },
      async authorize(credentials, request) {
        try {
          // Failed attempts can trigger an RPC call (contract-wallet check): keep them scarce.
          await rateLimit(request, { limit: 10, windowMs: 60_000, scope: "siwe-sign-in" });
        } catch (err) {
          logLimiterFailure(err);
          return null;
        }
        const proof = siweProofSchema.safeParse(credentials);
        if (!proof.success) return null;

        const db = await getDb();
        const address = await verifySiweProof(db, proof.data, expectedSiweSite(request.url), "sign-in");
        if (!address) return null;

        const user = await resolveWalletUser(db, address);
        return {
          id: user.id,
          name: user.name ?? address.slice(0, 6) + "..." + address.slice(-4),
          address,
        };
      },
    }),
    // Email login with a one-time code (#61), only where mail can go out. Codes come from
    // POST /api/auth/email/code. (The old "email" provider accepted any password for any
    // address and was removed in M0.4, #5.)
    ...(canSendMail()
      ? [
          Credentials({
            id: "email-code",
            name: "Email",
            credentials: {
              email: { type: "email" },
              code: { type: "text" },
            },
            async authorize(credentials, request) {
              try {
                await rateLimit(request, { limit: 20, windowMs: 60_000, scope: "email-code-sign-in" });
              } catch (err) {
                logLimiterFailure(err);
                return null;
              }
              const email = normalizeEmail(credentials?.email);
              const code = credentials?.code;
              if (!email || !isCodeFormat(code)) return null;

              const db = await getDb();
              if (!(await verifyCode(db, authSecret(), email, code, Math.floor(Date.now() / 1000)))) return null;
              // The address is the identity: it was just proven by the code.
              const id = await resolveOAuthUser(db, "email", email, null);
              return { id };
            },
          }),
        ]
      : []),
  ],
  callbacks: {
    async jwt({ token, user, account, trigger }) {
      const signingIn = !!user;
      if (account && (account.type === "oauth" || account.type === "oidc")) {
        // JWT sessions without an adapter: Auth.js gives OAuth users a random id on every
        // login. Map the provider account to a stable app user instead.
        const db = await getDb();
        token.userId = await resolveOAuthUser(db, account.provider, account.providerAccountId, user?.name);
        Object.assign(token, await shownFields(db, token.userId as string));
      } else if (user) {
        token.userId = user.id;
        Object.assign(token, await shownFields(await getDb(), user.id as string));
      }

      // Every JWT is tied to a row in auth_sessions; without a live row it is dead
      // (signed out, revoked, user deleted). Returning null clears the cookie.
      if (signingIn) {
        token.sid = await createSession(await getDb(), token.userId as string, account?.provider ?? "unknown");
        // When this sign-in happened, for actions that need a recent one (requireRecentSignIn).
        // It sits in the signed JWT, so the client cannot move it.
        token.signedInAt = Math.floor(Date.now() / 1000);
      } else {
        if (typeof token.sid !== "string" || typeof token.userId !== "string") return null;
        // "unknown" = D1 unreachable: keep the session rather than sign everyone out for good.
        // Revocation waits for D1, but so does every write a revoked cookie could attempt.
        if (!keepsToken(await sessionState(getDb, token.sid, token.userId))) return null;
      }

      if (trigger === "update" && token.userId) {
        // After linking/unlinking a wallet or editing the profile (client calls update({}); its
        // payload is ignored): re-read what the session shows from the database.
        Object.assign(token, await shownFields(await getDb(), token.userId as string));
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.userId as string;
      (session.user as { address?: string }).address = token.address as string | undefined;
      (session as { signedInAt?: number }).signedInAt =
        typeof token.signedInAt === "number" ? token.signedInAt : undefined;
      return session;
    },
  },
  pages: {
    signIn: "/login",
    // Failed callbacks too, instead of Auth.js's bare error page; the login page explains.
    error: "/login",
  },
  session: {
    strategy: "jwt",
    maxAge: SESSION_MAX_AGE_S,
  },
  events: {
    async signOut(message) {
      const sid = "token" in message ? message.token?.sid : undefined;
      if (typeof sid === "string") await revokeSession(await getDb(), sid);
    },
  },
  secret: process.env.NEXTAUTH_SECRET,
}));
