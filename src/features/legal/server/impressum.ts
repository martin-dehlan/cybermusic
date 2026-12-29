import { isWorkerRuntime } from "@/lib/cf-env";
import type { Impressum } from "../types";

type Env = Record<string, string | undefined>;

/** What the page shows in dev and tests when the values are not set. Never in production. */
export const PLACEHOLDER: Impressum = {
  name: "Placeholder: IMPRESSUM_NAME is not set",
  address: ["Placeholder: IMPRESSUM_ADDRESS is not set"],
};

/**
 * Who runs the site (M6.6, #45). The name and postal address are personal data and this repo is
 * public, so they exist only in the environment: Worker secrets when deployed. The address is one
 * line with commas (`wrangler secret put` reads one line); each part becomes a line on the page.
 *
 * null = production without both values. The page then says so and scripts/smoke-legal.mjs fails.
 */
export function readImpressum(env: Env = process.env): Impressum | null {
  const name = env.IMPRESSUM_NAME?.trim();
  const address = (env.IMPRESSUM_ADDRESS ?? "")
    .split(/,|\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (name && address.length > 0) return { name, address };
  return env.NODE_ENV !== "production" && !isWorkerRuntime() ? PLACEHOLDER : null;
}
