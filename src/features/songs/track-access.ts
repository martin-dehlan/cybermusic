import type { Song, Track } from "@/types";
import { mayBeMinted } from "./minted";

/**
 * Whether the UI offers upload and record on a track: to the track's creator and to the musician
 * who claimed it (#102), until the song may be minted (#104). The same rule as
 * PUT /api/tracks/[id]/upload, which is what enforces it.
 */
export function mayAddAudio(
  song: Pick<Song, "status" | "metaUrl">,
  track: Pick<Track, "creatorId" | "editorId">,
  userId: string | null | undefined
): boolean {
  if (!userId || mayBeMinted(song.status, song.metaUrl)) return false;
  return track.creatorId === userId || track.editorId === userId;
}
