import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors, Conflict, Unauthorized } from "@/lib/api-error";
import { parseJson } from "@/lib/api-validate";
import { connectWalletSchema } from "@/lib/schemas";
import { requireUserId } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { expectedSiweDomain, verifySiweProof } from "@/lib/siwe";

/** Link a wallet to the signed-in account. Needs a SIWE proof that the user controls it. */
export const PUT = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 10, windowMs: 60_000, scope: "connect-wallet" });
  const userId = await requireUserId();
  const proof = await parseJson(req, connectWalletSchema);
  const db = await getDb();

  const address = await verifySiweProof(db, proof, expectedSiweDomain(req.url));
  if (!address) throw Unauthorized("Wallet signature could not be verified");

  const existing = await db.first<{ id: string }>(
    "SELECT id FROM users WHERE address = ?",
    address
  );
  if (existing && existing.id !== userId) {
    throw Conflict("Wallet already linked to another account");
  }

  await db.run("UPDATE users SET address = ? WHERE id = ?", address, userId);
  return NextResponse.json({ success: true, address });
});
