import { defineConfig, devices } from "@playwright/test";
import { E2E_AUTH_SECRET, E2E_DB_PATH, E2E_GITHUB_CLIENT_ID, E2E_GITHUB_CLIENT_SECRET, E2E_MAIL_OUTBOX } from "./e2e/auth";

const PORT = process.env.PLAYWRIGHT_PORT ?? "3100";
const baseURL = `http://localhost:${PORT}`;
const TEST_DB_PATH = E2E_DB_PATH;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts$/,
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [["list"]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `next dev -p ${PORT}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT,
      CYBERMUSIC_DB_PATH: TEST_DB_PATH,
      // Test-only secret so e2e/auth.ts can mint session cookies for seeded users.
      NEXTAUTH_SECRET: E2E_AUTH_SECRET,
      AUTH_SECRET: E2E_AUTH_SECRET,
      GITHUB_CLIENT_ID: E2E_GITHUB_CLIENT_ID,
      GITHUB_CLIENT_SECRET: E2E_GITHUB_CLIENT_SECRET,
      // No Gmail values: sign-in codes land in this file (e2e/email-code.spec.ts reads them).
      EMAIL_DEV_OUTBOX: E2E_MAIL_OUTBOX,
    },
  },
});

process.env.CYBERMUSIC_DB_PATH = TEST_DB_PATH;
