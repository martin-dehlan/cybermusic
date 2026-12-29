import { test, expect } from "@playwright/test";
import { SEED } from "./global-setup";
import { sessionHeaders } from "./auth";

test("landing page renders", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/cybermusic/i);
  await expect(page.locator("body")).toBeVisible();
});

test("songs API returns seeded song", async ({ request }) => {
  const res = await request.get("/api/songs");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as Array<{ id: number; name: string }>;
  expect(Array.isArray(body)).toBe(true);
  expect(body.some((s) => s.id === SEED.songId && s.name === SEED.songName)).toBe(true);
});

test("POST /api/songs without auth returns 401", async ({ request }) => {
  const res = await request.post("/api/songs", {
    data: { name: "Test", duration: 60, bpm: 120 },
  });
  expect(res.status()).toBe(401);
  const body = await res.json();
  expect(body.error).toBe("Unauthorized");
});

test("POST /api/songs with auth but invalid body returns 400 validation", async ({
  request,
}) => {
  const res = await request.post("/api/songs", {
    headers: await sessionHeaders(SEED.userId, { "content-type": "application/json" }),
    data: { name: "", duration: -1, bpm: 99999 },
  });
  expect(res.status()).toBe(400);
  const body = await res.json();
  expect(body.error).toBe("Validation failed");
});

test("forged x-user-id header is ignored (no session = 401)", async ({ request }) => {
  const res = await request.post("/api/songs", {
    headers: { "x-user-id": SEED.userId, "content-type": "application/json" },
    data: { name: "Forged", duration: 60, bpm: 120 },
  });
  expect(res.status()).toBe(401);
});

test("unsigned wallet login no longer hands out a user id", async ({ request }) => {
  // The route was removed; the path now falls through to Auth.js's catch-all (400).
  const res = await request.post("/api/auth/wallet", {
    data: { address: "0x" + "a".repeat(40) },
  });
  expect(res.ok()).toBe(false);
  expect(await res.text()).not.toMatch(/"id"\s*:/);
});

test("SIWE nonce endpoint issues a fresh nonce each time", async ({ request }) => {
  const a = await request.get("/api/auth/siwe");
  const b = await request.get("/api/auth/siwe");
  expect(a.status()).toBe(200);
  const [na, nb] = [(await a.json()).nonce, (await b.json()).nonce];
  expect(na).toMatch(/^[a-zA-Z0-9]{8,}$/);
  expect(na).not.toBe(nb);
});

test("linking a wallet needs a session and a SIWE proof", async ({ request }) => {
  const anon = await request.put("/api/users/connect-wallet", {
    data: { message: "x", signature: "0x00" },
  });
  expect(anon.status()).toBe(401);

  const bareAddress = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders(SEED.userId, { "content-type": "application/json" }),
    data: { address: "0x" + "a".repeat(40) },
  });
  expect(bareAddress.status()).toBe(400);

  const badProof = await request.put("/api/users/connect-wallet", {
    headers: await sessionHeaders(SEED.userId, { "content-type": "application/json" }),
    data: { message: "not a siwe message", signature: "0x00" },
  });
  expect(badProof.status()).toBe(401);
});

test("play endpoint rate-limits rapid requests", async ({ request }) => {
  const codes: number[] = [];
  for (let i = 0; i < 8; i++) {
    const res = await request.post(`/api/songs/${SEED.songId}/play`);
    codes.push(res.status());
  }
  expect(codes).toContain(429);
  expect(codes.filter((c) => c === 200).length).toBe(5);
});

test("track can be claimed exactly once", async ({ request }) => {
  const first = await request.put(`/api/tracks/${SEED.trackId}/claim`, {
    headers: await sessionHeaders(SEED.userId),
  });
  expect([200, 409]).toContain(first.status());

  const second = await request.put(`/api/tracks/${SEED.trackId}/claim`, {
    headers: await sessionHeaders(SEED.userId),
  });
  expect(second.status()).toBe(409);
});

test("login page offers wallet sign-in and no password field", async ({ page }) => {
  await page.goto("/login");
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /connect wallet/i })).toBeVisible();
  await expect(main.getByRole("button", { name: /continue with google/i })).toBeVisible();
  await expect(main.getByRole("button", { name: /continue with github/i })).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});
