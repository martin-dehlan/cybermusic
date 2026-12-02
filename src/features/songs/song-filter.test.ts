import { describe, expect, it } from "vitest";
import type { Song, Track } from "@/types";
import { filterSongs } from "./song-filter";

const track = (instrument: string) => ({ instrument }) as Track;
const song = (p: Partial<Song> & { id: number }): Song =>
  ({ name: `Song ${p.id}`, duration: 60, bpm: 120, image: "", creatorId: "u", status: "open", createdAt: 0, ...p }) as Song;

const songs = [
  song({ id: 1, name: "Night Drive", genre: "Synthwave", plays: 5, tracks: [track("Bass")] }),
  song({ id: 2, name: "Morning Jam", genre: "Jazz", plays: 20, tracks: [track("Piano"), track("Drums")] }),
  song({ id: 3, name: "Drive Home", genre: "Jazz", plays: 1, status: "minted" as Song["status"] }),
];
const ids = (list: Song[]) => list.map((s) => s.id);

describe("filterSongs", () => {
  it("filters by genre (regression: Discover genre filter did not update)", () => {
    expect(ids(filterSongs(songs, { genre: "Jazz" }))).toEqual([2, 3]);
    expect(ids(filterSongs(songs, { genre: "Synthwave" }))).toEqual([1]);
  });

  it("returns everything with an empty filter, in API order", () => {
    expect(ids(filterSongs(songs, {}))).toEqual([1, 2, 3]);
  });

  it("searches names case-insensitively", () => {
    expect(ids(filterSongs(songs, { search: "drive" }))).toEqual([1, 3]);
  });

  it("filters by instrument and status", () => {
    expect(ids(filterSongs(songs, { instrument: "Piano" }))).toEqual([2]);
    expect(ids(filterSongs(songs, { status: "minted" }))).toEqual([3]);
  });

  it("combines filters", () => {
    expect(ids(filterSongs(songs, { genre: "Jazz", search: "drive" }))).toEqual([3]);
  });

  it("sorts by track count and by plays without mutating the input", () => {
    expect(ids(filterSongs(songs, { sortBy: "tracks" }))).toEqual([2, 1, 3]);
    expect(ids(filterSongs(songs, { sortBy: "plays" }))).toEqual([2, 1, 3]);
    expect(ids(songs)).toEqual([1, 2, 3]);
  });
});
