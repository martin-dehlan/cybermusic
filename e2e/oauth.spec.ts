import { test, expect } from "@playwright/test";
import { E2E_GITHUB_CLIENT_ID, E2E_GOOGLE_CLIENT_ID } from "./auth";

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

test("Google sign-in redirects to Google with the configured client id", async ({ request, baseURL }) => {
  expect((await (await request.get("/api/auth/providers")).json()).google).toBeTruthy();
  const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
  const res = await request.post("/api/auth/signin/google", {
    form: { csrfToken, callbackUrl: "/main" },
    maxRedirects: 0,
  });
  const target = new URL(res.headers()["location"]);
  expect(target.hostname).toBe("accounts.google.com");
  expect(target.searchParams.get("client_id")).toBe(E2E_GOOGLE_CLIENT_ID);
  expect(target.searchParams.get("redirect_uri")).toBe(`${baseURL}/api/auth/callback/google`);
  expect(target.searchParams.get("scope")).toBe("openid profile");
  expect(target.searchParams.get("code_challenge_method")).toBe("S256");
});

for (const [what, query, code] of [
  ["cancelled", "error=access_denied&iss=https%3A%2F%2Faccounts.google.com", "OAuthCallbackError"],
  ["broken (no issuer)", "error=access_denied", "Configuration"],
]) {
  test(`a ${what} Google sign-in lands on the login page with a message`, async ({ page }) => {
    await page.goto(`/api/auth/callback/google?${query}`);
    await expect(page).toHaveURL(new RegExp(`/login\\?error=${code}$`));
    await expect(page.getByText("Sign-in was not completed. Try again or sign in another way.")).toBeVisible();
  });
}

test("login page with only Google configured: Google, no GitHub", async ({ page }) => {
  await page.route("**/api/auth/providers", (route) =>
    route.fulfill({
      json: { google: { id: "google", name: "Google", type: "oidc", signinUrl: "", callbackUrl: "" } },
    })
  );
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/a google login is enough/i)).toBeVisible();
  await expect(page.getByText(/continue with github/i)).toHaveCount(0);
});

test("login page without OAuth configured: no Google or GitHub option", async ({ page }) => {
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
  await expect(page.getByText(/continue with google/i)).toHaveCount(0);
});
