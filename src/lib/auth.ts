import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import { v4 as uuidv4 } from "uuid";
import { getDb } from "./db";
import { siweProofSchema } from "./schemas";
import { expectedSiweDomain, verifySiweProof } from "./siwe";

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
        const proof = siweProofSchema.safeParse(credentials);
        if (!proof.success) return null;

        const db = await getDb();
        const address = await verifySiweProof(db, proof.data, expectedSiweDomain(request.url));
        if (!address) return null;

        let user = await db.first<{ id: string; name: string | null }>(
          "SELECT id, name FROM users WHERE address = ?",
          address
        );

        if (!user) {
          const id = uuidv4();
          await db.run(
            "INSERT INTO users (id, address, auth_provider) VALUES (?, ?, 'siwe')",
            id,
            address
          );
          user = { id, name: null };
        }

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
    async jwt({ token, user }) {
      if (user) {
        token.userId = user.id;
        token.address = (user as { address?: string }).address;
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
  },
  secret: process.env.NEXTAUTH_SECRET,
});
