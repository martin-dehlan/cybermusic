import { NextResponse } from "next/server";
import { Forbidden, HttpError, TooMany, withErrors } from "@/lib/api-error";
import { isSameOriginRequest } from "@/lib/api-auth";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { getDb } from "@/lib/db";
import { authSecret } from "@/lib/auth/secret";
import { CODE_TTL_S, issueCode, normalizeEmail, voidCode } from "@/lib/auth/email-code";
import { MailError, canSendMail, sendMail } from "@/lib/mail";

/**
 * Send a sign-in code to an address (#61). The code is checked by the "email-code" provider
 * (/api/auth/callback/email-code). Any address may ask: an unknown one gets an account on its
 * first sign-in, so the answer says nothing about who has one.
 */
export const POST = withErrors(async (req) => {
  if (!isSameOriginRequest(req.headers)) throw Forbidden("Cross-site request");
  await rateLimit(req, { limit: 10, windowMs: 10 * 60_000, scope: "email-code-send" });
  if (!canSendMail()) throw new HttpError(503, "Email sign-in is not available");

  const body = (await req.json().catch(() => null)) as { email?: unknown } | null;
  const email = normalizeEmail(body?.email);
  if (!email) throw new HttpError(400, "Enter a valid email address");

  const db = await getDb();
  const issued = await issueCode(db, authSecret(), email, Math.floor(Date.now() / 1000), clientIp(req));
  if (!issued.ok) {
    if (issued.reason === "budget") {
      throw new HttpError(503, "Email sign-in is busy today. Sign in with a wallet or GitHub.", { busy: true });
    }
    throw TooMany(
      issued.reason === "too-soon" ? "Wait a minute before asking for a new code" : "Too many codes asked for. Try again later.",
      issued.retryAfter
    );
  }

  try {
    await sendMail({
      to: email,
      subject: `Your Cybermusic sign-in code: ${issued.code}`,
      text: [
        `Your sign-in code is ${issued.code}.`,
        "",
        `It works once and expires in ${CODE_TTL_S / 60} minutes.`,
        "If you didn't ask for it, ignore this email: nobody can sign in without the code.",
      ].join("\n"),
    });
  } catch (err) {
    await voidCode(db, email);
    if (err instanceof MailError) console.error("[email-code]", err.message);
    else console.error("[email-code] mail failed");
    throw new HttpError(502, "The email could not be sent. Try again in a minute.");
  }

  return NextResponse.json({ sent: true }, { headers: { "Cache-Control": "no-store" } });
});
