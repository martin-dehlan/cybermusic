import { NextResponse } from "next/server";
import { isSameOriginRequest } from "@/lib/api-auth";
import { getDb } from "@/lib/db";
import { Forbidden, withErrors } from "@/lib/api-error";
import { parseSmallJson } from "@/lib/api-validate";
import { authSecret } from "@/lib/auth/secret";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { createNoticeSchema, NOTICE_BODY_MAX } from "@/features/moderation/schemas";
import { createNotice } from "@/features/moderation/server/notices";

/**
 * Notice of illegal content (M6.5). No account needed, so there is no requireUserId(): the limits
 * per sender are here and in createNotice(). The answer is only the reference number.
 */
export const POST = withErrors(async (req) => {
  if (!isSameOriginRequest(req.headers)) throw Forbidden("Cross-site request");
  await rateLimit(req, { limit: 20, windowMs: 10 * 60_000, scope: "notice" });
  const notice = await parseSmallJson(req, createNoticeSchema, NOTICE_BODY_MAX);
  const result = await createNotice(await getDb(), { ip: clientIp(req), secret: authSecret() }, new URL(req.url).host, notice);
  return NextResponse.json(result, { status: 201, headers: { "Cache-Control": "no-store" } });
});
