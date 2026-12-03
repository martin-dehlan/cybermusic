import { test, expect } from "@playwright/test";
import { E2E_GITHUB_CLIENT_ID } from "./auth";

// #96: an unset client id sent users to github.com/login/oauth/authorize?client_id=undefined.
test("GitHub sign-in redirects to GitHub with the configured client id", async ({ request }) => {
  expect((await (await request.get("/api/auth/providers")).json()).github).toBeTruthy();
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  const res = await request.post("/api/auth/signin/github", {
    form: { csrfToken, callbackUrl: "/main" },
    maxRedirects: 0,
  });
  const target = new URL(res.headers()["location"]);
  expect(target.hostname).toBe("github.com");
  expect(target.searchParams.get("client_id")).toBe(E2E_GITHUB_CLIENT_ID);
});

test("login page without GitHub configured: no GitHub option", async ({ page }) => {
  await page.route("**/api/auth/providers", (route) =>
    route.fulfill({
      json: { siwe: { id: "siwe", name: "Ethereum", type: "credentials", signinUrl: "", callbackUrl: "" } },
    })
  );
  const providers = page.waitForResponse((r) => r.url().includes("/api/auth/providers"));
  await page.goto("/login");
  await providers;
  await expect(page.getByRole("main").getByRole("button", { name: /connect wallet/i })).toBeVisible({ timeout: 15_000 });
  // getByText also counts hidden copies (aria-hidden while loading), so this fails if the block stays.
  await expect(page.getByText(/continue with github/i)).toHaveCount(0);
  await expect(page.getByText(/github login/i)).toHaveCount(0);
});
