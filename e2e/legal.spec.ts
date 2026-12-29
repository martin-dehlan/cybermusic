import { test, expect } from "@playwright/test";
import { E2E_IMPRESSUM } from "./auth";

// One journey instead of a test per page: with fullyParallel, four tests made the dev server compile
// these routes at the same time, and tests in other files then ran into their timeouts.
test("from the login page through the terms and the privacy policy to the Impressum", async ({ page }) => {
  test.slow(); // each page is compiled by the dev server on its first visit
  const main = page.getByRole("main");
  const open = async (link: string, path: string, title: string) => {
    await page.getByRole("contentinfo").getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(path, { timeout: 30_000 });
    await expect(main.getByRole("heading", { level: 1, name: title })).toBeVisible();
  };

  await page.goto("/login");
  await expect(main.getByRole("link", { name: "terms of use" })).toHaveAttribute("href", "/terms");
  await expect(main.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
  await open("Terms", "/terms", "Terms of use");
  await open("Privacy", "/privacy", "Privacy policy");

  // Without the values the page says so and can be loaded again.
  let configured = false;
  await page.route("**/api/impressum", (route) =>
    configured ? route.continue() : route.fulfill({ status: 503, json: { error: "not set" } })
  );
  await open("Impressum", "/impressum", "Impressum");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(main.getByText("The name and address could not be loaded.")).toBeVisible();
  configured = true;
  await main.getByRole("button", { name: "Try again" }).click();
  // The name and address from the environment, one line each.
  for (const line of [E2E_IMPRESSUM.name, "Example Street 1", "12345 Example Town"]) {
    await expect(main.getByText(line, { exact: true })).toBeVisible({ timeout: 30_000 });
  }
});
