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
