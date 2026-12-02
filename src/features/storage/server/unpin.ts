import type { Db } from "@/lib/db";
import { captureError } from "@/lib/sentry";
import type { PinataClient } from "./pinata";
import { cidFromUrl } from "./quota";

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
  /** Pinata refused or failed: kept, logged, counted against the quota until retried. */
  failed: string[];
}

/** URLs (gateway or ipfs://) to the unique CIDs in them. */
export function cidsOf(urls: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const u of urls) {
    const cid = u ? cidFromUrl(u) : null;
    if (cid) out.add(cid);
  }
  return [...out];
}

/**
 * Unpin every upload of these CIDs that nothing refers to any more. Call it after the
 * rows that referred to them are gone. Best effort: a Pinata failure does not undo the
 * delete the user asked for; the upload row stays so it can be retried and still counts.
 */
export async function releaseCids(db: Db, pinata: PinataClient | null, cids: string[]): Promise<UnpinReport> {
  const report: UnpinReport = { unpinned: [], kept: [], failed: [] };
  for (const cid of cids) {
    if (await db.first(REFERENCES_SQL, cid, cid, cid, cid)) {
      report.kept.push(cid);
      continue;
    }
    const rows = await db.all<{ id: string; file_id: string | null }>(
      "SELECT id, file_id FROM uploads WHERE cid = ? AND status = 'complete'",
      cid
    );
    if (rows.length === 0) continue; // not ours (seed covers, legacy pins)
    if (!pinata) {
      report.failed.push(cid);
      continue;
    }
    let ok = true;
    for (const row of rows) {
      try {
        if (row.file_id) await pinata.deleteFile(row.file_id);
        await db.run("DELETE FROM uploads WHERE id = ?", row.id);
      } catch (err) {
        ok = false;
        console.error("[storage] unpin failed", cid);
        captureError(err, { cid, uploadId: row.id });
      }
    }
    (ok ? report.unpinned : report.failed).push(cid);
  }
  return report;
}

/**
 * Account deletion: unpin everything the user uploaded that no remaining song or track
 * uses. Run it after the user's songs and tracks are deleted and before the user row
 * (whose ON DELETE CASCADE would otherwise drop the upload rows without unpinning).
 */
export async function releaseUserUploads(db: Db, pinata: PinataClient | null, userId: string): Promise<UnpinReport> {
  const rows = await db.all<{ cid: string }>(
    "SELECT DISTINCT cid FROM uploads WHERE user_id = ? AND status = 'complete' AND cid IS NOT NULL",
    userId
  );
  return releaseCids(
    db,
    pinata,
    rows.map((r) => r.cid)
  );
}
