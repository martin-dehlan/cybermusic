import { test, expect, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import fs from "node:fs";
import { E2E_DB_PATH, E2E_MAIL_OUTBOX } from "./auth";

// Email sign-in with a one-time code (#61). Without Gmail values the e2e server writes each
// mail to E2E_MAIL_OUTBOX; the code is read from there, as a user reads it from their inbox.

test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.61" } });

const uniqueEmail = (tag: string) => `e2e-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

async function codeFor(email: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(() => {
      const lines = fs.existsSync(E2E_MAIL_OUTBOX) ? fs.readFileSync(E2E_MAIL_OUTBOX, "utf8").trim().split("\n") : [];
      const mails = lines.filter(Boolean).map((l) => JSON.parse(l) as { to: string; text: string });
      const last = mails.filter((m) => m.to === email).at(-1);
      code = last?.text.match(/\b(\d{6})\b/)?.[1];
      return code;
    })
    .toBeTruthy();
  return code!;
}

async function askForCode(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await expect(page.getByText(/we sent a 6-digit code/i)).toBeVisible({ timeout: 15_000 });
}

test("sign in with an emailed code, once; the address becomes the account", async ({ page, request }) => {
  const email = uniqueEmail("ok");
  await askForCode(page, email.toUpperCase());
  const code = await codeFor(email);

  await page.getByLabel("Sign-in code").fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/main", { timeout: 15_000 });

  const session = await (await page.request.get("/api/auth/session")).json();
  expect(session.user.id).toBeTruthy();
  const db = new Database(E2E_DB_PATH, { readonly: true });
  try {
    const row = db
      .prepare("SELECT user_id FROM user_identities WHERE provider = 'email' AND provider_account_id = ?")
      .get(email) as { user_id: string } | undefined;
    expect(row?.user_id).toBe(session.user.id);
  } finally {
    db.close();
  }

  // The same code again (another client): refused, it was used up.
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  const again = await request.post("/api/auth/callback/email-code", {
    form: { csrfToken, email, code },
    maxRedirects: 0,
  });
  expect(again.headers()["location"] ?? "").toContain("error=");
});

test("a wrong code says so; after 5 tries the right code no longer works", async ({ page }) => {
  const email = uniqueEmail("tries");
  await askForCode(page, email);
  const code = await codeFor(email);
  const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, "0");

  const tryCode = async (value: string) => {
    await page.getByLabel("Sign-in code").fill(value);
    const answered = page.waitForResponse((r) => r.url().includes("/api/auth/callback/email-code"));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await answered;
    await expect(page.getByText(/wrong or has expired/)).toBeVisible();
  };
  for (let i = 0; i < 5; i++) await tryCode(wrong);
  await tryCode(code);
  await expect(page).toHaveURL(/\/login/);
});

test("send-code API: one code a minute, cross-site refused, bad address refused", async ({ request }) => {
  const email = uniqueEmail("api");
  expect((await request.post("/api/auth/email/code", { data: { email } })).status()).toBe(200);
  const soon = await request.post("/api/auth/email/code", { data: { email } });
  expect(soon.status()).toBe(429);
  expect(soon.headers()["retry-after"]).toBeTruthy();

  const cross = await request.post("/api/auth/email/code", {
    data: { email: uniqueEmail("cross") },
    headers: { "sec-fetch-site": "cross-site" },
  });
  expect(cross.status()).toBe(403);

  expect((await request.post("/api/auth/email/code", { data: { email: "nope" } })).status()).toBe(400);
});
