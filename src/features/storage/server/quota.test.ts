import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import type { Db } from "@/lib/db";
import { HttpError } from "@/lib/api-error";
import { memoryDb } from "@/lib/testing/memory-db";
import { mockPinata, mockReceive, resetMockStore, verifyMockToken } from "./pinata-mock";
import { cidFromUrl, ownsUpload, userUsage, globalUsage, RESERVATION_SECONDS_AFTER_EXPIRY } from "./quota";
import { completeUpload, createUpload, UPLOAD_URL_TTL_SECONDS } from "./uploads";
import type { PinataClient } from "./pinata";

const NOW = 1_800_000_000;
const MB = 1024 * 1024;

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e.status;
    throw e;
  }
  return 0;
}

describe("storage quota and budget", () => {
  let db: Db;
  let pinata: PinataClient;

  beforeEach(async () => {
    resetMockStore();
    vi.stubEnv("STORAGE_USER_QUOTA_MB", "10");
    vi.stubEnv("PINATA_BUDGET_MB", "40");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    db = memoryDb();
    pinata = mockPinata("http://localhost:3000");
    for (const u of ["alice", "bob", "carol", "dave", "erin"])
      await db.run("INSERT INTO users (id, auth_provider) VALUES (?, 'github')", u);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const sign = (user: string, size: number, now = NOW) =>
    createUpload(db, pinata, user, { kind: "audio", mimeType: "audio/webm", size }, now);

  async function uploadAndComplete(user: string, size: number, now = NOW) {
    const t = await sign(user, size, now);
    const claims = await verifyMockToken(new URL(t.url).searchParams.get("t")!, now);
    const f = await mockReceive(claims!, new Blob([new Uint8Array(size)], { type: "audio/webm" }));
    return completeUpload(db, pinata, user, t.uploadId, f.id, now);
  }

  it("signs for exactly the declared size, so a bigger file is refused at upload", async () => {
    const t = await sign("alice", 1000);
    const claims = await verifyMockToken(new URL(t.url).searchParams.get("t")!, NOW);
    expect(claims?.max).toBe(1000);
    await expect(mockReceive(claims!, new Blob([new Uint8Array(1001)], { type: "audio/webm" }))).rejects.toThrow(
      /too large/
    );
  });

  it("counts completed and pending uploads against the user's quota", async () => {
    await uploadAndComplete("alice", 4 * MB);
    await sign("alice", 3 * MB); // pending, reserved
    expect(await userUsage(db, "alice", NOW)).toEqual({
      usedBytes: 4 * MB,
      reservedBytes: 3 * MB,
      quotaBytes: 10 * MB,
    });
    expect(await status(sign("alice", 4 * MB))).toBe(413);
    expect(await status(sign("alice", 3 * MB))).toBe(0); // exactly at the quota is fine
    expect(await status(sign("bob", 4 * MB))).toBe(0); // quotas are per user
  });

  it("releases a reservation once the URL and grace period are over", async () => {
    await sign("alice", 9 * MB);
    expect(await status(sign("alice", 2 * MB))).toBe(413);
    const later = NOW + UPLOAD_URL_TTL_SECONDS + RESERVATION_SECONDS_AFTER_EXPIRY + 1;
    expect(await status(sign("alice", 2 * MB, later))).toBe(0);
  });

  it("gives the reservation back when signing fails", async () => {
    const failing: PinataClient = {
      ...pinata,
      signUpload: async () => {
        throw new HttpError(502, "Upload service unavailable");
      },
    };
    expect(await status(createUpload(db, failing, "alice", { kind: "audio", mimeType: "audio/webm", size: MB }, NOW))).toBe(502);
    expect((await userUsage(db, "alice", NOW)).reservedBytes).toBe(0);
  });

  it("alerts once at 80% of the budget and refuses uploads past 100%", async () => {
    const warn = console.warn as unknown as ReturnType<typeof vi.fn>;
    for (const u of ["alice", "bob", "carol"]) await uploadAndComplete(u, 10 * MB); // 30 of 40 MB
    expect(warn).not.toHaveBeenCalled();

    await uploadAndComplete("dave", 3 * MB); // 33 MB -> 82%
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/at 8\d%/);
    await uploadAndComplete("dave", 1 * MB); // still above 80%, same day: no second alert
    expect(warn).toHaveBeenCalledTimes(1);

    expect(await globalUsage(db, NOW)).toBe(34 * MB);
    expect(await status(sign("erin", 7 * MB))).toBe(507);
    expect(String(warn.mock.calls[1][0])).toMatch(/exhausted/);
    expect(await db.all("SELECT level FROM storage_alerts ORDER BY id")).toEqual([{ level: "warn" }, { level: "full" }]);
  });

  it("ties a track URL to the uploader's own completed audio", async () => {
    const { url, cid } = await uploadAndComplete("alice", 100);
    expect(await ownsUpload(db, "alice", url, "audio")).toBe(true);
    expect(await ownsUpload(db, "alice", `ipfs://${cid}`, "audio")).toBe(true);
    expect(await ownsUpload(db, "bob", url, "audio")).toBe(false);
    expect(await ownsUpload(db, "alice", url, "image")).toBe(false);
    expect(await ownsUpload(db, "alice", "https://gateway.pinata.cloud/ipfs/QmSomeoneElse", "audio")).toBe(false);
  });

  it("finds the cid in gateway URLs and ipfs URIs", () => {
    expect(cidFromUrl("https://gateway.pinata.cloud/ipfs/bafyabc")).toBe("bafyabc");
    expect(cidFromUrl("https://x.mypinata.cloud/ipfs/bafyabc?filename=a.webm")).toBe("bafyabc");
    expect(cidFromUrl("ipfs://bafyabc/meta.json")).toBe("bafyabc");
    expect(cidFromUrl("https://example.com/a.mp3")).toBeNull();
  });
});
