import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { withErrors } from "@/lib/api-error";
import { rateLimit } from "@/lib/rate-limit";
import { issueSiweNonce } from "@/lib/siwe";

/** Issue a single-use nonce for a SIWE message (sign-in or wallet link). */
export const GET = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 20, windowMs: 60_000, scope: "siwe-nonce" });
  const nonce = await issueSiweNonce(await getDb());
  return NextResponse.json({ nonce }, { headers: { "Cache-Control": "no-store" } });
});
