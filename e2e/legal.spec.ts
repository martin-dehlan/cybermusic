import { test, expect } from "@playwright/test";
import { E2E_IMPRESSUM } from "./auth";

test("the footer leads to the terms, the privacy policy and the Impressum", async ({ page }) => {
  test.slow(); // four pages, each compiled by the dev server on its first visit
  await page.goto("/notice");
  const footer = page.getByRole("contentinfo");
  for (const [link, path] of [
    ["Terms", "/terms"],
    ["Privacy", "/privacy"],
    ["Impressum", "/impressum"],
  ]) {
    await footer.getByRole("link", { name: link, exact: true }).click();
    await expect(page).toHaveURL(path, { timeout: 30_000 });
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  }
});

test("the Impressum shows the name and address from the environment, one line each", async ({ page }) => {
  await page.goto("/impressum");
  const main = page.getByRole("main");
  for (const line of [E2E_IMPRESSUM.name, "Example Street 1", "12345 Example Town"]) {
    await expect(main.getByText(line, { exact: true })).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("without the values the Impressum says so and can be loaded again", async ({ page }) => {
  let configured = false;
  await page.route("**/api/impressum", (route) =>
    configured ? route.continue() : route.fulfill({ status: 503, json: { error: "not set" } })
  );
  await page.goto("/impressum");
  await expect(page.getByText("The name and address could not be loaded.")).toBeVisible({ timeout: 30_000 });
  configured = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText(E2E_IMPRESSUM.name, { exact: true })).toBeVisible();
});

test("the login page links the terms and the privacy policy", async ({ page }) => {
  await page.goto("/login");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "terms of use" })).toHaveAttribute("href", "/terms");
  await expect(main.getByRole("link", { name: "privacy policy" })).toHaveAttribute("href", "/privacy");
});
