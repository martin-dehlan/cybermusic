import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { getDb } from "@/lib/db";
import { siweProofSchema } from "./schemas";
import { expectedSiweSite, verifySiweProof } from "./siwe";
import { rateLimit } from "@/lib/rate-limit";
import { resolveOAuthUser, resolveWalletUser } from "./identities";
import { SESSION_MAX_AGE_S, createSession, revokeSession, touchSession } from "./sessions";

async function sessionState(sid: string, userId: string) {
  let db;
  try {
    db = await getDb();
  } catch (err) {
    console.error("[auth] db unavailable for session check", err);
    return "unknown" as const;
  }
  return touchSession(db, sid, userId);
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    GitHub({
      clientId: process.env.GITHUB_CLIENT_ID,
      clientSecret: process.env.GITHUB_CLIENT_SECRET,
    }),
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
        } catch {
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
    // Email login returns as a one-time code (#61). The old "email" provider accepted any
    // password for any address and was removed in M0.4 (#5).
  ],
  callbacks: {
    async jwt({ token, user, account, trigger }) {
      const signingIn = !!user;
      if (account && (account.type === "oauth" || account.type === "oidc")) {
        // JWT sessions without an adapter: Auth.js gives OAuth users a random id on every
        // login. Map the provider account to a stable app user instead.
        const db = await getDb();
        token.userId = await resolveOAuthUser(db, account.provider, account.providerAccountId, user?.name);
        const row = await db.first<{ address: string | null }>("SELECT address FROM users WHERE id = ?", token.userId);
        token.address = row?.address ?? undefined;
      } else if (user) {
        token.userId = user.id;
        token.address = (user as { address?: string }).address;
      }

      // Every JWT is tied to a row in auth_sessions; without a live row it is dead
      // (signed out, revoked, user deleted). Returning null clears the cookie.
      if (signingIn) {
        token.sid = await createSession(await getDb(), token.userId as string);
      } else {
        if (typeof token.sid !== "string" || typeof token.userId !== "string") return null;
        // "unknown" = D1 unreachable: keep the session rather than sign everyone out for good.
        // Revocation waits for D1, but so does every write a revoked cookie could attempt.
        if ((await sessionState(token.sid, token.userId)) === "dead") return null;
      }

      if (trigger === "update" && token.userId) {
        // e.g. after linking a wallet: re-read what the session shows.
        const db = await getDb();
        const row = await db.first<{ address: string | null }>("SELECT address FROM users WHERE id = ?", token.userId);
        token.address = row?.address ?? undefined;
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id = token.userId as string;
      (session.user as { address?: string }).address = token.address as string | undefined;
      return session;
    },
  },
  pages: {
    signIn: "/login",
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
});
