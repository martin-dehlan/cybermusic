import { isWorkerRuntime } from "./cf-env";

/**
 * Outgoing mail (#61): the Gmail API, sent as GMAIL_SENDER with an OAuth refresh token
 * (scope gmail.send). Google's own servers send it, so a gmail.com From passes SPF/DKIM/DMARC.
 *
 * Without the Gmail values, `next dev` and e2e write the mail to EMAIL_DEV_OUTBOX (a JSON-lines
 * file) or the server log instead. Never in production or the Worker: there, no values means
 * no email sign-in (the login page hides it).
 */

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

type Env = Record<string, string | undefined>;

interface GmailConfig {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  sender: string;
}

export function gmailConfig(env: Env = process.env): GmailConfig | null {
  const clientId = env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
  const refreshToken = env.GMAIL_REFRESH_TOKEN?.trim();
  const sender = env.GMAIL_SENDER?.trim();
  if (!clientId || !clientSecret || !refreshToken || !sender) return null;
  return { clientId, clientSecret, refreshToken, sender };
}

function devFallback(env: Env): boolean {
  return env.NODE_ENV !== "production" && !isWorkerRuntime();
}

/** Whether mail can go out at all: Gmail is configured, or this is dev/e2e. */
export function canSendMail(env: Env = process.env): boolean {
  return !!gmailConfig(env) || devFallback(env);
}

export class MailError extends Error {}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function accessToken(cfg: GmailConfig, fetchFn: typeof fetch): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const res = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !body.access_token) {
    // invalid_grant = token revoked or expired: redo step 4 of the setup on #61.
    throw new MailError(`gmail token refresh failed: ${res.status} ${body.error ?? ""}`.trim());
  }
  cachedToken = { value: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return body.access_token;
}

function base64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 5322 message for the Gmail API's `raw` field. Header values must be single-line ASCII. */
export function rawMessage(from: string, msg: MailMessage): string {
  for (const v of [from, msg.to, msg.subject]) {
    if (/[\r\n]/.test(v) || /[^\x20-\x7e]/.test(v)) throw new MailError("mail header must be one line of ASCII");
  }
  const lines = [
    `From: Cybermusic <${from}>`,
    `To: ${msg.to}`,
    `Subject: ${msg.subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 8bit",
    "",
    msg.text,
  ];
  return base64url(new TextEncoder().encode(lines.join("\r\n")));
}

export async function sendMail(msg: MailMessage, env: Env = process.env, fetchFn: typeof fetch = fetch): Promise<void> {
  const cfg = gmailConfig(env);
  if (!cfg) {
    if (!devFallback(env)) throw new MailError("mail is not configured");
    if (env.EMAIL_DEV_OUTBOX) {
      const fs = await import("node:fs");
      fs.appendFileSync(env.EMAIL_DEV_OUTBOX, JSON.stringify({ ...msg, at: Date.now() }) + "\n");
    } else {
      console.info(`[mail] dev only, not sent. To: ${msg.to}\nSubject: ${msg.subject}\n${msg.text}`);
    }
    return;
  }
  const token = await accessToken(cfg, fetchFn);
  const res = await fetchFn("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ raw: rawMessage(cfg.sender, msg) }),
  });
  if (!res.ok) {
    if (res.status === 401) cachedToken = null;
    throw new MailError(`gmail send failed: ${res.status}`);
  }
}

/** Tests only. */
export function resetMailTokenCache(): void {
  cachedToken = null;
}
