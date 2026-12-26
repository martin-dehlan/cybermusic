import { test, expect } from "@playwright/test";
import { SEED } from "./global-setup";
import { sessionCookie } from "./auth";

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
