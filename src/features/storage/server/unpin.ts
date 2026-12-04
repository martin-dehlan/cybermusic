import type { Db } from "@/lib/db";
import { captureError } from "@/lib/sentry";
import type { PinataClient } from "./pinata";
import { cidFromUrl, RESERVATION_SECONDS_AFTER_EXPIRY, UPLOAD_URL_TTL_SECONDS } from "./quota";

/**
 * Delete = unpin (#26). When a song, track or account goes, the files only it used are
 * removed from Pinata and their `uploads` rows deleted, which also frees the quota.
 *
 * Unpinning only removes *our* copy: anyone who fetched the CID (gateways, other IPFS
 * nodes, people) may still have it. The UI says so before deleting.
 */

/** Places a CID can be in use. A file is only unpinned when none of them refer to it. */
const REFERENCES_SQL = `
  SELECT 1 FROM tracks WHERE instr(ipfs_url, ?) > 0
  UNION ALL SELECT 1 FROM songs WHERE instr(ipfs_url, ?) > 0 OR instr(image, ?) > 0 OR instr(meta_url, ?) > 0
  LIMIT 1`;

export interface UnpinReport {
  unpinned: string[];
  /** Still referenced elsewhere (a fork, another track): kept. */
  kept: string[];
  /** Pinata refused or failed, or not configured: the row stays, still counts, and the sweep retries it. */
  failed: string[];
}

/** An unattached upload younger than this may still be on its way to a track: never released. */
export const SETTLE_SECONDS = UPLOAD_URL_TTL_SECONDS + RESERVATION_SECONDS_AFTER_EXPIRY;

/** URLs (gateway or ipfs://) to the unique CIDs in them. */
export function cidsOf(urls: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const u of urls) {
    const cid = u ? cidFromUrl(u) : null;
    if (cid) out.add(cid);
  }
  return [...out];
}

/** Record that the user's upload of this URL is now used, so a later release may unpin it at once. */
export async function markAttached(db: Db, userId: string, url: string | null | undefined, now: number): Promise<void> {
  const cid = url ? cidFromUrl(url) : null;
  if (!cid) return;
  await db.run(
    "UPDATE uploads SET attached_at = ? WHERE cid = ? AND user_id = ? AND status = 'complete' AND attached_at IS NULL",
    now,
    cid,
    userId
  );
}

/**
 * Unpin the uploads of these CIDs that nothing refers to any more. Call it after the rows
 * that referred to them are gone. Uploads that were never attached and are younger than
 * SETTLE_SECONDS are left alone (someone may be about to attach the same bytes).
 *
 * Never throws: the delete the user asked for has already happened. A failure keeps the
 * row (it still counts against the quota), is logged and sent to Sentry, and the sweep in
 * createUpload retries it.
 */
export async function releaseCids(
  db: Db,
  pinata: PinataClient | null,
  cids: string[],
  now = Math.floor(Date.now() / 1000),
  settleSeconds = SETTLE_SECONDS
): Promise<UnpinReport> {
  const report: UnpinReport = { unpinned: [], kept: [], failed: [] };
  for (const cid of cids) {
    try {
      if (await db.first(REFERENCES_SQL, cid, cid, cid, cid)) {
        report.kept.push(cid);
        continue;
      }
      const rows = await db.all<{ id: string; file_id: string | null }>(
        `SELECT id, file_id FROM uploads
         WHERE cid = ? AND status = 'complete' AND (attached_at IS NOT NULL OR completed_at <= ?)`,
        cid,
        now - settleSeconds
      );
      if (rows.length === 0) continue; // not ours (seed covers, legacy pins), or still settling
      if (!pinata) {
        report.failed.push(cid);
        continue;
      }
      for (const row of rows) {
        if (row.file_id) await pinata.deleteFile(row.file_id);
        await db.run("DELETE FROM uploads WHERE id = ?", row.id);
      }
      report.unpinned.push(cid);
    } catch (err) {
      report.failed.push(cid);
      console.error("[storage] unpin failed", cid);
      captureError(err, { cid });
    }
  }
  return report;
}

/**
 * Retry failed unpins and collect uploads that were never used, for one user: their
 * complete uploads that nothing refers to and that are past the settle time (or were
 * attached once). Runs when the user signs a new upload, a few at a time.
 */
export async function sweepUserUploads(
  db: Db,
  pinata: PinataClient | null,
  userId: string,
  now: number,
  limit = 5
): Promise<UnpinReport> {
  if (!pinata) return { unpinned: [], kept: [], failed: [] };
  const rows = await db.all<{ cid: string }>(
    `SELECT DISTINCT u.cid FROM uploads u
     WHERE u.user_id = ? AND u.status = 'complete' AND u.cid IS NOT NULL
       -- NFT metadata can be referenced on-chain only (tokenURI): never collected by the sweep.
       AND u.kind <> 'metadata'
       AND (u.attached_at IS NOT NULL OR u.completed_at <= ?)
       AND NOT EXISTS (SELECT 1 FROM tracks t WHERE instr(t.ipfs_url, u.cid) > 0)
       AND NOT EXISTS (SELECT 1 FROM songs s
                       WHERE instr(s.ipfs_url, u.cid) > 0 OR instr(s.image, u.cid) > 0 OR instr(s.meta_url, u.cid) > 0)
     ORDER BY u.completed_at
     LIMIT ?`,
    userId,
    now - SETTLE_SECONDS,
    limit
  );
  return releaseCids(
    db,
    pinata,
    rows.map((r) => r.cid),
    now
  );
}

/**
 * Account deletion: unpin everything the user uploaded that no remaining song or track
 * uses. Run it after the user's songs and tracks are deleted and before the user row
 * (whose ON DELETE CASCADE would otherwise drop the upload rows without unpinning).
 */
export async function releaseUserUploads(
  db: Db,
  pinata: PinataClient | null,
  userId: string,
  now = Math.floor(Date.now() / 1000)
): Promise<UnpinReport> {
  const rows = await db.all<{ cid: string }>(
    // NFT metadata can be referenced on-chain only (tokenURI): kept, as in the sweep.
    "SELECT DISTINCT cid FROM uploads WHERE user_id = ? AND status = 'complete' AND cid IS NOT NULL AND kind <> 'metadata'",
    userId
  );
  // The account is going: its uploads cannot be "about to be attached" any more (no settle).
  return releaseCids(
    db,
    pinata,
    rows.map((r) => r.cid),
    now,
    0
  );
}
