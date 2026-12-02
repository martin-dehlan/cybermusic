import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The Worker's per-request env, as OpenNext's getCloudflareContext would return it.
const workerEnv: { DB?: unknown } = {};
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: async () => ({ env: workerEnv }),
}));

const fakeD1 = {
  prepare: () => ({
    bind() {
      return this;
    },
    first: async () => ({ via: "d1" }),
    all: async () => ({ results: [] }),
    run: async () => ({ meta: { last_row_id: 0, changes: 0 } }),
  }),
  batch: async () => [],
};

async function freshDb() {
  vi.resetModules(); // getDb caches the SQLite adapter per module instance
  return import("./db");
}

describe("getDb picks the database by runtime", () => {
  beforeEach(() => {
    delete workerEnv.DB;
    process.env.CYBERMUSIC_DB_PATH = ":memory:";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.CYBERMUSIC_DB_PATH;
  });

  it("on Node (dev, build, tests) uses local SQLite", async () => {
    const { getDb } = await freshDb();
    const db = await getDb();
    expect(await db.first<{ one: number }>("SELECT 1 AS one")).toEqual({ one: 1 });
  });

  it("in the Worker uses the D1 binding", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    workerEnv.DB = fakeD1;
    const { getDb } = await freshDb();
    const db = await getDb();
    expect(await db.first("SELECT 1")).toEqual({ via: "d1" });
  });

  it("in the Worker without a DB binding fails instead of falling back to SQLite", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const { getDb } = await freshDb();
    await expect(getDb()).rejects.toThrow(/D1 binding DB is missing/);
  });

  it("detects the Worker by OpenNext's request context even if the user agent differs", async () => {
    vi.stubGlobal("navigator", { userAgent: "something-else" });
    const key = Symbol.for("__cloudflare-context__");
    (globalThis as Record<symbol, unknown>)[key] = {};
    try {
      const { getDb } = await freshDb();
      await expect(getDb()).rejects.toThrow(/D1 binding DB is missing/);
    } finally {
      delete (globalThis as Record<symbol, unknown>)[key];
    }
  });
});
