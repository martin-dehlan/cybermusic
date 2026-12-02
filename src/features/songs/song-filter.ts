import type { Song } from "@/types";

export type SongSort = "newest" | "tracks" | "plays";

export interface SongFilter {
  search?: string;
  instrument?: string;
  status?: string;
  genre?: string;
  sortBy?: SongSort;
}

/**
 * Filter and sort songs for the Discover list. Pure, so the page can compute it on every
 * render (the React Compiler memoizes it) without a hand-written dependency list.
 * "newest" keeps the API order (newest first).
 */
export function filterSongs(songs: Song[], f: SongFilter): Song[] {
  let result = songs;
  if (f.search) {
    const q = f.search.toLowerCase();
    result = result.filter((s) => s.name.toLowerCase().includes(q));
  }
  if (f.instrument) {
    result = result.filter((s) => s.tracks?.some((t) => t.instrument === f.instrument));
  }
  if (f.status) result = result.filter((s) => s.status === f.status);
  if (f.genre) result = result.filter((s) => s.genre === f.genre);
  if (f.sortBy === "tracks") {
    result = [...result].sort((a, b) => (b.tracks?.length ?? 0) - (a.tracks?.length ?? 0));
  } else if (f.sortBy === "plays") {
    result = [...result].sort((a, b) => (b.plays ?? 0) - (a.plays ?? 0));
  }
  return result;
}
