import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { addOAuthIdentity, sessionCookie, sessionHeaders } from "./auth";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6).
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.88" } });

const json = { "content-type": "application/json" };

function newUser() {
  const id = randomUUID();
  addOAuthIdentity(id, `gh-${id}`);
  return id;
}

test("account API: export is a JSON download of your own data", async ({ request }) => {
  const id = newUser();
  await request.patch("/api/users/me", { headers: await sessionHeaders(id, json), data: { name: "Lin" } });
  const res = await request.get("/api/users/me/export", { headers: await sessionHeaders(id) });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-disposition"]).toMatch(/^attachment; filename="cybermusic-data-\d{4}-\d{2}-\d{2}\.json"$/);
  expect(res.headers()["cache-control"]).toBe("no-store");
  const data = await res.json();
  expect(data.user).toMatchObject({ id, name: "Lin" });
  expect(data.identities).toEqual([expect.objectContaining({ provider: "github", providerAccountId: `gh-${id}` })]);
  expect((await request.get("/api/users/me/export")).status()).toBe(401);
});

test("account API: delete needs the confirm word and a same-site session, then the account is gone", async ({ request }) => {
  const id = newUser();
  const del = async (data: unknown, extra: Record<string, string> = {}) =>
    (await request.delete("/api/users/me", { headers: await sessionHeaders(id, { ...json, ...extra }), data })).status();

  expect(await del({})).toBe(400);
  expect(await del({ confirm: "yes" })).toBe(400);
  expect(await del({ confirm: "delete" }, { "sec-fetch-site": "cross-site" })).toBe(403);
  expect((await request.delete("/api/users/me", { headers: json, data: { confirm: "delete" } })).status()).toBe(401);

  // A sign-in older than 10 minutes is not enough to delete (#105); the account stays.
  const stale = await request.delete("/api/users/me", {
    headers: await sessionHeaders(id, json, { signedInAt: Math.floor(Date.now() / 1000) - 11 * 60 }),
    data: { confirm: "delete" },
  });
  expect(stale.status()).toBe(403);
  expect((await stale.json()).details).toEqual({ reauth: true });
  expect((await request.get(`/api/users/${id}`)).status()).toBe(200);

  const res = await request.delete("/api/users/me", { headers: await sessionHeaders(id, json), data: { confirm: "delete" } });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ songsDeleted: 0, songsKept: 0 });
  expect((await request.get(`/api/users/${id}`)).status()).toBe(404);
});

test("account page: delete from your profile signs you out", async ({ page, context, baseURL }) => {
  const id = newUser();
  await context.addCookies([await sessionCookie(id, baseURL!)]);
  await page.goto("/profile");
  const section = page.getByRole("region", { name: "Your data" });
  await expect(section.getByRole("link", { name: "Download your data" })).toHaveAttribute("href", "/api/users/me/export", {
    timeout: 15_000,
  });

  await section.getByRole("button", { name: "Delete account" }).click();
  const submit = section.getByRole("button", { name: "Delete my account" });
  await expect(submit).toBeDisabled();
  await section.getByLabel(/type "delete" to confirm/i).fill("delete");
  await submit.click();

  await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
  await expect(page.getByRole("link", { name: /get started/i })).toBeVisible({ timeout: 15_000 });
});

test("account page: an old sign-in asks you to sign in again and keeps the account", async ({ page, context, baseURL, request }) => {
  const id = newUser();
  await context.addCookies([await sessionCookie(id, baseURL!, { signedInAt: Math.floor(Date.now() / 1000) - 11 * 60 })]);
  await page.goto("/profile");
  const section = page.getByRole("region", { name: "Your data" });
  await section.getByRole("button", { name: "Delete account" }).click({ timeout: 15_000 });
  await section.getByLabel(/type "delete" to confirm/i).fill("delete");
  await section.getByRole("button", { name: "Delete my account" }).click();

  await expect(section.getByText(/needs a recent sign-in/i)).toBeVisible({ timeout: 15_000 });
  expect((await request.get(`/api/users/${id}`)).status()).toBe(200);
  await section.getByRole("button", { name: "Sign in again" }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 15_000 });
});
