import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, Conflict, Unauthorized } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { connectWalletSchema } from "@/lib/auth/schemas";
import { requireUserId } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { expectedSiweSite, isUniqueViolation, verifySiweProof } from "@/lib/auth/siwe";
import { hasNonWalletSignIn } from "@/lib/auth/identities";
import { revokeUserSessionsByMethod } from "@/lib/auth/sessions";

const LINKED_ELSEWHERE = "Wallet already linked to another account";

/** Link a wallet to the signed-in account. Needs a SIWE proof made for linking. */
export const PUT = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 10, windowMs: 60_000, scope: "connect-wallet" });
  const userId = await requireUserId();
  const proof = await parseJson(req, connectWalletSchema);
  const db = await getDb();

  const address = await verifySiweProof(db, proof, expectedSiweSite(req.url), "link-wallet");
  if (!address) throw Unauthorized("Wallet signature could not be verified");

  const existing = await db.first<{ id: string }>("SELECT id FROM users WHERE address = ?", address);
  if (existing && existing.id !== userId) throw Conflict(LINKED_ELSEWHERE);

  try {
    const { changes } = await db.run("UPDATE users SET address = ? WHERE id = ?", address, userId);
    // A session whose user row is gone (deleted account) links nothing.
    if (changes !== 1) throw Unauthorized();
  } catch (err) {
    // Lost a race against another account linking the same wallet.
    if (isUniqueViolation(err)) throw Conflict(LINKED_ELSEWHERE);
    throw err;
  }
  return NextResponse.json({ success: true, address });
});

/**
 * Unlink the account's wallet and end the sessions it signed in. Refused when the wallet is the
 * only way to sign in: the account would be unreachable. Signing in with that wallet later
 * creates a new, separate account.
 */
export const DELETE = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 10, windowMs: 60_000, scope: "unlink-wallet" });
  const userId = await requireUserId();
  const db = await getDb();

  const user = await db.first<{ address: string | null }>("SELECT address FROM users WHERE id = ?", userId);
  if (!user) throw Unauthorized();
  if (!user.address) return NextResponse.json({ success: true, address: null });
  if (!(await hasNonWalletSignIn(db, userId))) {
    throw Conflict("This wallet is your only way to sign in. Add another login before unlinking it.");
  }

  await db.run("UPDATE users SET address = NULL WHERE id = ?", userId);
  // Cut off sessions the wallet signed in (a lost or leaked wallet is the usual reason to
  // unlink). If this request itself came from one, its own session ends too.
  await revokeUserSessionsByMethod(db, userId, "siwe");
  return NextResponse.json({ success: true, address: null });
});
