import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { addOAuthIdentity, sessionCookie, sessionHeaders } from "./auth";

// Own rate-limit bucket (keyed by client IP, see the note in link-wallet.spec.ts and #6).
test.use({ extraHTTPHeaders: { "x-forwarded-for": "203.0.113.77" } });

const json = { "content-type": "application/json" };

function newUser() {
  const id = randomUUID();
  addOAuthIdentity(id, `gh-${id}`);
  return id;
}

test("profile API: update own name, bio and avatar; public view has no private fields", async ({ request }) => {
  const id = newUser();
  const res = await request.patch("/api/users/me", {
    headers: await sessionHeaders(id, json),
    data: { name: "  Ada  ", bio: "Plays bass\nand harp", avatar: "Harp" },
  });
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ id, name: "Ada", bio: "Plays bass\nand harp", avatar: "Harp" });

  const pub = await (await request.get(`/api/users/${id}`)).json();
  expect(pub).toMatchObject({ name: "Ada", avatar: "Harp" });
  expect(Object.keys(pub)).not.toContain("authProvider");
  expect(Object.keys(pub)).not.toContain("email");
});

test("profile API: refuses anonymous, cross-site, unknown fields and invalid avatars", async ({ request }) => {
  const id = newUser();
  expect((await request.patch("/api/users/me", { headers: json, data: { name: "x" } })).status()).toBe(401);
  expect(
    (await request.patch("/api/users/me", { headers: await sessionHeaders(id, { ...json, "sec-fetch-site": "cross-site" }), data: { name: "x" } })).status()
  ).toBe(403);
  for (const data of [{ name: "x", is_admin: 1 }, { avatar: "Kazoo" }, { bio: "b".repeat(281) }, {}]) {
    expect((await request.patch("/api/users/me", { headers: await sessionHeaders(id, json), data })).status()).toBe(400);
  }
});

test("public profile page: /profile/<id> renders through the static shell", async ({ page, request }) => {
  const id = newUser();
  await request.patch("/api/users/me", { headers: await sessionHeaders(id, json), data: { name: "Grace", bio: "Drummer" } });

  await page.goto(`/profile/${id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Grace" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Drummer")).toBeVisible();
  await expect(page.getByRole("button", { name: /edit profile/i })).toHaveCount(0);
});

test("profile page: a malformed id shows not found", async ({ page }) => {
  await page.goto("/profile/%E0%A4%A");
  await expect(page.getByRole("heading", { name: /profile not found/i })).toBeVisible({ timeout: 15_000 });
});

test("profile page: unknown id shows not found", async ({ page }) => {
  await page.goto(`/profile/${randomUUID()}`);
  await expect(page.getByRole("heading", { name: /profile not found/i })).toBeVisible({ timeout: 15_000 });
});

test("profile page: /profile without a session asks to sign in", async ({ page }) => {
  await page.goto("/profile");
  await expect(page.getByRole("link", { name: /sign in/i }).last()).toBeVisible({ timeout: 15_000 });
});

test("own profile: edit name, bio and avatar", async ({ page, context, baseURL }) => {
  test.setTimeout(60_000);
  const id = newUser();
  await context.addCookies([await sessionCookie(id, baseURL!)]);

  await page.goto(`/profile/${id}`);
  // Cancel returns focus to the Edit profile button; opening focuses the first field.
  await page.getByRole("button", { name: /edit profile/i }).click();
  await expect(page.getByLabel("Display name")).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: /edit profile/i })).toBeFocused();

  await page.getByRole("button", { name: /edit profile/i }).click();
  await page.getByLabel("Display name").fill("Hedy");
  await page.getByLabel("Bio").fill("Writes songs at night");
  await page.getByRole("radio", { name: "Piano" }).check();
  await page.getByRole("button", { name: /save profile/i }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Hedy" })).toBeVisible();
  await expect(page.getByText("Writes songs at night")).toBeVisible();
  // The navbar shows the new name (session refreshed from the database).
  await expect(page.getByRole("navigation").getByRole("link", { name: "Hedy" })).toBeVisible();
  expect(await (await page.request.get(`/api/users/${id}`)).json()).toMatchObject({ name: "Hedy", avatar: "Piano" });

  // Clearing the name keeps a navbar link to the profile.
  await page.getByRole("button", { name: /edit profile/i }).click();
  await page.getByLabel("Display name").fill("");
  await page.getByRole("button", { name: /save profile/i }).click();
  await expect(page.getByRole("navigation").getByRole("link", { name: "Your profile" })).toBeVisible();

  // Plain /profile is your own profile.
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Anonymous" })).toBeVisible({ timeout: 15_000 });
});
