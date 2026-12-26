import { test, expect } from "@playwright/test";
import { SEED } from "./global-setup";
import { sessionCookie } from "./auth";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { installMockWallet, switchMockWalletChain } from "./mock-wallet";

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

// Every state the header's wallet widget can take. A wrapped button never widens the page, so the
// page width alone does not show a squeezed header.
for (const signedIn of [true, false])
  test(`the header fits from a 360 px phone up in every wallet state, signed ${signedIn ? "in" : "out"} (#133)`, async ({ page, context, baseURL }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 360, height: 780 });
    await installMockWallet(page, privateKeyToAccount(generatePrivateKey()));
    // A long name: the three letters the other specs use would hide a squeezed header.
    if (signedIn) await context.addCookies([await sessionCookie(SEED.userId, baseURL!, { name: "Maximiliane Musterfrau-Beispiel" })]);
    await page.goto("/discover");
    const nav = page.getByRole("navigation");
    /** What does not fit: a sideways scroll, wrapped text, or neighbours that touch. */
    const problems = () =>
      nav.evaluate((el) => {
        const found: string[] = [];
        if (document.documentElement.scrollWidth > window.innerWidth) found.push("page scrolls sideways");
        const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(texts.currentNode);
          const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
          if (tops.size > 1) found.push(`wraps: ${texts.currentNode.textContent}`);
        }
        const boxes = [...el.querySelectorAll("a, button")]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 0)
          .sort((a, b) => a.left - b.left);
        for (let i = 1; i < boxes.length; i++) if (boxes[i].left < boxes[i - 1].right + 2) found.push(`item ${i} touches the one before it`);
        return found;
      });

    /** At 360 px and on both sides of the header's breakpoints (640 ours, 768 RainbowKit's). */
    const expectFits = async (state: string) => {
      for (const width of [360, 639, 640, 767, 768]) {
        await page.setViewportSize({ width, height: 780 });
        // RainbowKit draws the connected buttons wider for a moment (under 150 ms), then settles.
        await expect.poll(problems, `${state} at ${width} px`).toEqual([]);
        // The name is the only link to one's own profile.
        if (signedIn && width >= 640) await expect(nav.getByRole("link", { name: /^Maximiliane/ })).toBeVisible();
      }
    };

    // The session arrives after the first paint; only then is the header at its fullest.
    if (signedIn) await expect(nav.getByRole("button", { name: "Logout" })).toBeVisible();
    const connect = nav.getByRole("button", { name: /^connect/i });
    await expect(connect).toBeVisible({ timeout: 20_000 });
    await expectFits("no wallet");
    await page.setViewportSize({ width: 360, height: 780 });

    await connect.click();
    await page.getByRole("dialog").getByRole("button", { name: /e2e wallet/i }).click();
    await expect(nav.getByTestId("rk-account-button")).toBeVisible();
    await expectFits("connected");

    await switchMockWalletChain(page, "0x1");
    await expect(nav.getByText("Wrong network")).toBeVisible();
    await expectFits("wrong network");
  });
