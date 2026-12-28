import type { Db } from "@/lib/db";
import { DELETED_USER_ID } from "@/lib/deleted-user";
import { mayBeMinted } from "@/features/songs/minted";
import type { ModerationTarget, ReportTargetType } from "../schemas";

export interface TargetRef {
  type: ReportTargetType;
  id: number;
}

/** A target plus what only the server needs. */
export interface LoadedTarget extends ModerationTarget {
  /** Who gets the notification; null when their account is gone. */
  uploaderId: string | null;
  /** Every file of it, for unpinning. */
  urls: string[];
}

interface Row {
  id: number;
  label: string;
  song_id: number;
  song_name: string;
  song_status: string;
  song_meta_url: string | null;
  song_mix: string | null;
  uploader_id: string;
  uploader_name: string | null;
  audio_url: string | null;
  files: string;
  is_down: number;
  song_is_down: number;
}

const down = (type: ReportTargetType, id: string) =>
  `EXISTS (SELECT 1 FROM takedowns d WHERE d.target_type = '${type}' AND d.target_id = ${id})`;
const SONG_COLUMNS = `s.id AS song_id, s.name AS song_name, s.status AS song_status, s.meta_url AS song_meta_url,
  s.ipfs_url AS song_mix, u.id AS uploader_id, u.name AS uploader_name, ${down("song", "s.id")} AS song_is_down`;

/** All file URLs of a song `s` or a track `t`, separated by spaces. */
export const FILES_SQL = {
  song: `COALESCE(s.ipfs_url, '') || ' ' || s.image || ' ' ||
         COALESCE((SELECT group_concat(t.ipfs_url, ' ') FROM tracks t WHERE t.song_id = s.id), '')`,
  track: "COALESCE(t.ipfs_url, '')",
};

// Ids come as one JSON array: D1 allows 100 bound parameters per statement.
const SQL: Record<ReportTargetType, string> = {
  song: `SELECT s.id, s.name AS label, ${SONG_COLUMNS}, s.ipfs_url AS audio_url, ${down("song", "s.id")} AS is_down,
           ${FILES_SQL.song} AS files
         FROM songs s JOIN users u ON u.id = s.creator_id
         WHERE s.id IN (SELECT value FROM json_each(?))`,
  // The uploader is who recorded it: the editor who claimed the track, else its creator.
  track: `SELECT t.id, t.instrument AS label, ${SONG_COLUMNS}, t.ipfs_url AS audio_url, ${down("track", "t.id")} AS is_down,
            ${FILES_SQL.track} AS files
          FROM tracks t JOIN songs s ON s.id = t.song_id JOIN users u ON u.id = COALESCE(t.editor_id, t.creator_id)
          WHERE t.id IN (SELECT value FROM json_each(?))`,
  comment: `SELECT c.id, c.body AS label, ${SONG_COLUMNS}, NULL AS audio_url, ${down("comment", "c.id")} AS is_down, '' AS files
            FROM comments c JOIN songs s ON s.id = c.song_id JOIN users u ON u.id = c.user_id
            WHERE c.id IN (SELECT value FROM json_each(?))`,
};

const keyOf = (t: TargetRef) => `${t.type}:${t.id}`;

/** The current state of these songs, tracks and comments, at most one query per type plus one for what is deleted. */
export async function loadTargets(db: Db, refs: TargetRef[]): Promise<(ref: TargetRef) => LoadedTarget> {
  const found = new Map<string, LoadedTarget>();
  for (const type of ["song", "track", "comment"] as const) {
    const ids = [...new Set(refs.filter((r) => r.type === type).map((r) => r.id))];
    if (ids.length === 0) continue;
    for (const r of await db.all<Row>(SQL[type], JSON.stringify(ids))) {
      found.set(keyOf({ type, id: r.id }), {
        type,
        id: r.id,
        exists: true,
        label: r.label,
        songId: r.song_id,
        songName: r.song_name,
        uploaderName: r.uploader_name,
        uploaderId: r.uploader_id === DELETED_USER_ID ? null : r.uploader_id,
        audioUrl: r.audio_url,
        mayBeInMix: type === "track" && !!r.song_mix,
        isDown: r.is_down === 1,
        songIsDown: r.song_is_down === 1,
        filesLocked: mayBeMinted(r.song_status, r.song_meta_url),
        files: r.files,
        urls: r.files.split(" ").filter(Boolean),
      });
    }
  }
  // Content that is deleted keeps its takedown: a notice about it was still answered by one.
  const missing = refs.filter((r) => !found.has(keyOf(r)));
  const wasDown = new Set<string>();
  if (missing.length > 0) {
    const rows = await db.all<TargetRef>(
      `SELECT d.target_type AS type, d.target_id AS id FROM takedowns d
       JOIN json_each(?) j ON d.target_type = json_extract(j.value, '$.type') AND d.target_id = json_extract(j.value, '$.id')`,
      JSON.stringify(missing.map(({ type, id }) => ({ type, id })))
    );
    for (const r of rows) wasDown.add(keyOf(r));
  }
  return (ref) =>
    found.get(keyOf(ref)) ?? {
      ...ref,
      exists: false,
      label: "",
      songId: null,
      songName: null,
      uploaderName: null,
      uploaderId: null,
      audioUrl: null,
      mayBeInMix: false,
      isDown: wasDown.has(keyOf(ref)),
      songIsDown: false,
      filesLocked: false,
      files: "",
      urls: [],
    };
}

/** What the admin page gets: no user id. */
export function publicTarget(t: LoadedTarget): ModerationTarget {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- left out on purpose
  const { uploaderId: _uploaderId, urls: _urls, ...rest } = t;
  return rest;
}
