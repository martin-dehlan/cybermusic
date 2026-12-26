import { describe, expect, it } from "vitest";
import { mayAddAudio } from "./track-access";

const song = { status: "open", metaUrl: null } as const;
const track = { creatorId: "owner", editorId: "claimer" };

describe("mayAddAudio (#102)", () => {
  it("allows the track's creator and the musician who claimed it", () => {
    expect(mayAddAudio(song, track, "owner")).toBe(true);
    expect(mayAddAudio(song, track, "claimer")).toBe(true);
  });

  it("refuses everyone else, signed out included", () => {
    expect(mayAddAudio(song, track, "stranger")).toBe(false);
    expect(mayAddAudio(song, track, null)).toBe(false);
    expect(mayAddAudio(song, track, undefined)).toBe(false);
    expect(mayAddAudio(song, { creatorId: "owner", editorId: null }, null)).toBe(false);
  });

  it("refuses everyone once the song may be minted, as the API does (#104)", () => {
    expect(mayAddAudio({ status: "meta", metaUrl: "ipfs://x" }, track, "claimer")).toBe(false);
    expect(mayAddAudio({ status: "open", metaUrl: "ipfs://x" }, track, "owner")).toBe(false);
    expect(mayAddAudio({ status: "minted", metaUrl: "ipfs://x" }, track, "owner")).toBe(false);
  });
});
