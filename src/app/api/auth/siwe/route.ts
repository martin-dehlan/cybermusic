import { NextRequest, NextResponse } from "next/server";
import { withErrors } from "@/lib/api-error";
import { rateLimit } from "@/lib/rate-limit";
import { issueSiweNonce } from "@/lib/auth/siwe";

/** Issue a nonce for a SIWE message (sign-in or wallet link). Stateless: no database write. */
export const GET = withErrors(async (req) => {
  await rateLimit(req as NextRequest, { limit: 20, windowMs: 60_000, scope: "siwe-nonce" });
  return NextResponse.json({ nonce: await issueSiweNonce() }, { headers: { "Cache-Control": "no-store" } });
});
