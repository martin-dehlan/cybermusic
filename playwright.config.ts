import { defineConfig, devices } from "@playwright/test";
import {
  E2E_AUTH_SECRET,
  E2E_DB_PATH,
  E2E_GITHUB_CLIENT_ID,
  E2E_GITHUB_CLIENT_SECRET,
  E2E_GOOGLE_CLIENT_ID,
  E2E_GOOGLE_CLIENT_SECRET,
  E2E_IMPRESSUM,
  E2E_MAIL_OUTBOX,
} from "./e2e/auth";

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
      AUTH_GOOGLE_ID: E2E_GOOGLE_CLIENT_ID,
      AUTH_GOOGLE_SECRET: E2E_GOOGLE_CLIENT_SECRET,
      // Gmail pinned empty: `next dev` loads .env, and a real refresh token there would send real
      // mail from the sender account. Codes land in this file instead (e2e/email-code.spec.ts).
      // An empty value already set in the environment is not overridden by .env.
      GMAIL_CLIENT_ID: "",
      GMAIL_CLIENT_SECRET: "",
      GMAIL_REFRESH_TOKEN: "",
      GMAIL_SENDER: "",
      EMAIL_DEV_OUTBOX: E2E_MAIL_OUTBOX,
      // Empty like the deployment: with an id from .env, connecting asks for Base Sepolia first
      // (CONNECT_CHAIN_ID) and e2e/wallet-browser.spec.ts would fail.
      NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: "",
      // Made up, so no run (or its trace) shows the real name and address from .env.
      IMPRESSUM_NAME: E2E_IMPRESSUM.name,
      IMPRESSUM_ADDRESS: E2E_IMPRESSUM.address,
      // A made-up address, so no e2e run can name the real contract from .env (e2e/mint-refresh.spec.ts).
      NEXT_PUBLIC_CONTRACT_ADDRESS: "0x00000000000000000000000000000000000000e2",
    },
  },
});

process.env.CYBERMUSIC_DB_PATH = TEST_DB_PATH;
