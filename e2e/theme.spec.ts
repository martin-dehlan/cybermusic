import { test, expect } from "@playwright/test";
import { SEED } from "./global-setup";
import { sessionCookie } from "./auth";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { installMockWallet } from "./mock-wallet";

// The app is dark on every device (#133): a light system theme must not turn the page white.
test.use({ colorScheme: "light", extraHTTPHeaders: { "x-forwarded-for": "203.0.113.133" } });

const PAGES = ["/", "/login", "/discover", "/overview", "/main", `/song/${SEED.songId}`, `/profile/${SEED.userId}`, "/nope"];

test("every page type stays dark on a light system theme (#133)", async ({ page, context, baseURL }) => {
  test.setTimeout(120_000); // cold `next dev` compiles every page here
  await context.addCookies([await sessionCookie(SEED.userId, baseURL!)]);
  for (const path of PAGES) {
    await page.goto(path);
    const look = await page.evaluate(() => {
      const body = getComputedStyle(document.body);
      return {
        background: body.backgroundColor,
        text: body.color,
        scheme: getComputedStyle(document.documentElement).colorScheme,
      };
    });
    expect.soft(look, path).toEqual({ background: "rgb(10, 10, 10)", text: "rgb(237, 237, 237)", scheme: "dark" });
  }
});

test("typed text in the email form is light on dark with a light system theme (#133)", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("form input").first()).toHaveCSS("color", "rgb(237, 237, 237)");
});

test("the wallet button in the header has RainbowKit's styles (#133)", async ({ page }) => {
  await page.goto("/");
  const connect = page.getByRole("navigation").getByRole("button", { name: /connect wallet/i });
  await expect(connect).toBeVisible({ timeout: 20_000 });
  await expect(connect).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(connect).not.toHaveCSS("border-radius", "0px");
});

test("the signed-in header fits a 360 px phone, wallet connected or not (#133)", async ({ page, context, baseURL }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 360, height: 780 });
  await installMockWallet(page, privateKeyToAccount(generatePrivateKey()));
  await context.addCookies([await sessionCookie(SEED.userId, baseURL!)]);
  await page.goto("/discover");
  const nav = page.getByRole("navigation");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  // The session arrives after the first paint; only then is the header at its fullest.
  await expect(nav.getByRole("button", { name: "Logout" })).toBeVisible();
  const connect = nav.getByRole("button", { name: /^connect/i });
  await expect(connect).toBeVisible({ timeout: 20_000 });
  const lines = await connect.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
  expect(lines).toBe(1);
  expect(await fits()).toBe(true);

  await connect.click();
  await page.getByRole("dialog").getByRole("button", { name: /e2e wallet/i }).click();
  await expect(connect).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await fits()).toBe(true);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/header-connected-360.png` });
});
