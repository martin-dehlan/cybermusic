import type { BatchStatement, Db } from "@/lib/db";
import { Conflict, Forbidden, NotFound } from "@/lib/api-error";
import { COVER_IMAGES } from "@/features/songs/covers";
import type { PinataClient } from "@/features/storage/server/pinata";
import { cidsOf, releaseCids } from "@/features/storage/server/unpin";
import { REPORT_REASONS, type ModerateInput, type ModerateResult, type ModerationAction, type ReportReason } from "../schemas";
import { splitCids } from "./lists";
import { loadTargets, type LoadedTarget } from "./targets";

/**
 * One admin decision (M6.4): log it, hide or show the content, clear its files, close its
 * reports and tell the uploader, in one batch, all or nothing. The files are unpinned after it.
 *
 * The caller checks requireAdmin(). The triggers of 202612271110_moderation.sql check again on
 * write, so an admin who loses the role in between, or a caller that forgot, changes nothing.
 */
export async function moderate(
  db: Db,
  pinata: PinataClient | null,
  adminId: string,
  input: ModerateInput,
  now = Math.floor(Date.now() / 1000)
): Promise<ModerateResult> {
  const ref = { type: input.targetType, id: input.targetId };
  const target = (await loadTargets(db, [ref]))(ref);
  // Reports of something its owner deleted can still be closed; there is nothing else to do with it.
  if (!target.exists && input.action !== "dismiss") throw NotFound(`This ${ref.type} no longer exists`);

  const deleteFiles = input.action === "delete_files" || (input.action === "takedown" && input.deleteFiles);
  if (deleteFiles && target.filesLocked) throw Conflict("The song may be minted, so its files stay");

  const at = [ref.type, ref.id];
  const log = (action: ModerationAction, reason: string | null, cids: string | null): BatchStatement => ({
    sql: `INSERT INTO moderation_actions (action, target_type, target_id, admin_id, reason, note, cids, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [action, ...at, adminId, reason, input.note || null, cids, now],
  });
  const batch: BatchStatement[] = [];

  if (input.action === "dismiss") {
    // Nothing to log when another admin closed them first.
    batch.push({
      sql: `INSERT INTO moderation_actions (action, target_type, target_id, admin_id, note, created_at)
            SELECT 'dismiss', ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM reports WHERE target_type = ? AND target_id = ? AND action_id IS NULL AND id <= ?)`,
      params: [...at, adminId, input.note || null, now, ...at, input.lastReportId],
    });
  }
  if (input.action === "restore") batch.push(log("restore", null, null), ...reopenEmptyTracks(target));
  if (input.action === "takedown") batch.push(log("takedown", input.reason, null));
  // The files of an earlier try too: their URLs are cleared, so only the log still knows them.
  const cids = deleteFiles ? [...new Set([...cidsOf(target.urls), ...(await loggedCids(db, at))])] : [];
  if (deleteFiles) batch.push(log("delete_files", null, cids.join(" ") || null), ...clearFiles(target));

  if (input.action === "takedown" || input.action === "dismiss") {
    batch.push({
      sql: `UPDATE reports SET action_id = (SELECT MAX(id) FROM moderation_actions
                                            WHERE target_type = ? AND target_id = ? AND action = ?)
            WHERE target_type = ? AND target_id = ? AND action_id IS NULL AND id <= ?`,
      // A takedown answers every report, also one that came in while the admin was deciding.
      params: [...at, input.action, ...at, input.action === "dismiss" ? input.lastReportId : Number.MAX_SAFE_INTEGER],
    });
  }
  const message = uploaderMessage(target, input);
  if (message && target.uploaderId) {
    // Links to the song only while it can be opened.
    batch.push({
      sql: `INSERT INTO notifications (user_id, type, message, song_id, created_at)
            VALUES (?, ?, ?, (SELECT id FROM visible_songs WHERE id = ?), ?)`,
      params: [target.uploaderId, `moderation_${input.action}`, message, target.songId, now],
    });
  }

  let results;
  try {
    results = await db.batch(batch);
  } catch (err) {
    throw refusal(err);
  }
  if (input.action === "dismiss" && results[0].changes === 0) throw Conflict("These reports are already closed");
  if (!deleteFiles) return { files: null };

  const report = await releaseCids(db, pinata, cids, now);
  return { files: { deleted: report.unpinned.length, keptInUse: report.kept.length, failed: report.failed.length } };
}

async function loggedCids(db: Db, at: unknown[]): Promise<string[]> {
  const rows = await db.all<{ cids: string | null }>(
    "SELECT cids FROM moderation_actions WHERE target_type = ? AND target_id = ? AND action = 'delete_files'",
    ...at
  );
  return rows.flatMap((r) => splitCids(r.cids));
}

/** SQL twin of mayBeMinted(): the mint may have started since the target was read. */
const NOT_MINTED = "meta_url IS NULL AND status NOT IN ('meta', 'minted')";

/**
 * Drop every reference to the target's files. A track keeps who recorded it and the rights
 * confirmation while it is down: that is what a dispute is about.
 */
function clearFiles(target: LoadedTarget): BatchStatement[] {
  if (target.type === "comment") return [];
  if (target.type === "track") {
    return [
      {
        sql: `UPDATE tracks SET ipfs_url = NULL WHERE id = ? AND song_id IN (SELECT id FROM songs WHERE ${NOT_MINTED})`,
        params: [target.id],
      },
    ];
  }
  return [
    {
      sql: `UPDATE tracks SET ipfs_url = NULL WHERE song_id = ? AND song_id IN (SELECT id FROM songs WHERE ${NOT_MINTED})`,
      params: [target.id],
    },
    { sql: `UPDATE songs SET ipfs_url = NULL, image = ? WHERE id = ? AND ${NOT_MINTED}`, params: [COVER_IMAGES[0], target.id] },
  ];
}

/** A restored track whose audio was deleted is an open track again, not an "uploaded" one without sound. */
function reopenEmptyTracks(target: LoadedTarget): BatchStatement[] {
  if (target.type === "comment") return [];
  return [
    {
      sql: `UPDATE tracks SET status = 'open', editor_id = NULL, rights_confirmed_at = NULL, rights_version = NULL
            WHERE ${target.type === "song" ? "song_id" : "id"} = ? AND status = 'uploaded' AND ipfs_url IS NULL`,
      params: [target.id],
    },
  ];
}

/** What the uploader reads. Never who reported it, nor the admin's note. */
function uploaderMessage(target: LoadedTarget, input: ModerateInput): string | null {
  const what = {
    song: `Your song "${target.songName}"`,
    track: `Your ${target.label} track on "${target.songName}"`,
    comment: `Your comment on "${target.songName}"`,
  }[target.type];
  if (input.action === "restore") return `${what} is visible again.`;
  if (input.action !== "takedown") return null;
  const why = input.reason === "other" ? "" : ` Reason: ${REPORT_REASONS[input.reason as ReportReason]}.`;
  return `${what} was taken down.${why}${input.deleteFiles ? " Its files were deleted." : ""}`;
}

/** The database's own refusals (RAISE in the triggers) as API errors. */
function refusal(err: unknown): unknown {
  const text = err instanceof Error ? err.message : "";
  if (text.includes("moderation: admins only")) return Forbidden("Admins only");
  if (text.includes("moderation: already taken down")) return Conflict("Already taken down");
  if (text.includes("moderation: not taken down")) return Conflict("Not taken down");
  return err;
}
