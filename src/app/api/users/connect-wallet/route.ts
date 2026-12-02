import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, Conflict, Unauthorized } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { connectWalletSchema } from "@/lib/auth/schemas";
import { requireUserId } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { expectedSiweSite, isUniqueViolation, verifySiweProof } from "@/lib/auth/siwe";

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
