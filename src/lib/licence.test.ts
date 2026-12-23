import { describe, it, expect } from "vitest";
import {
  attributionLine,
  licenceAttribute,
  licenceMetadata,
  CONTRIBUTION_LICENCE,
  ANONYMOUS_CONTRIBUTOR,
  UNNAMED_CONTRIBUTOR,
} from "./licence";
import { DELETED_USER_ID } from "./deleted-user";

describe("attributionLine", () => {
  it("credits each account once with its instruments, and names the licence", () => {
    const line = attributionLine("Night Drive", [
      { id: "u1", name: "Ada", instrument: "Bass" },
      { id: "u2", name: "Ben", instrument: "Drums" },
      { id: "u1", name: "Ada", instrument: "Vocals" },
    ]);
    expect(line).toBe(
      `“Night Drive” by Ada (Bass, Vocals), Ben (Drums) via Cybermusic, licensed under CC BY 4.0 (${CONTRIBUTION_LICENCE.url})`
    );
  });

  it("groups by account, not display name", () => {
    const line = attributionLine("S", [
      { id: "u1", name: "Alex", instrument: "Bass" },
      { id: "u2", name: "Alex", instrument: "Drums" },
    ]);
    expect(line).toContain("by Alex (Bass), Alex (Drums) via");
  });

  it("credits deleted accounts without a name or a count, since they share one id", () => {
    const former = (instrument: string) => ({ id: DELETED_USER_ID, name: null, instrument });
    expect(attributionLine("S", [{ id: "u1", name: "Ada", instrument: "Bass" }, former("Drums")])).toContain(
      `Ada (Bass), ${ANONYMOUS_CONTRIBUTOR} via`
    );
    expect(attributionLine("S", [former("Bass"), former("Drums")])).toContain("by one or more former contributors via");
  });

  it("never prints a name its owner asked to remove", () => {
    const line = attributionLine("S", [{ id: "u1", name: "Ada", nameRemoved: true, instrument: "Bass" }]);
    expect(line).toContain(`by ${ANONYMOUS_CONTRIBUTOR} via`);
    expect(line).not.toContain("Ada");
  });

  it("does not call an active account without a display name a former contributor", () => {
    expect(attributionLine("S", [{ id: "u2", name: null, instrument: "Bass" }])).toContain(`by ${UNNAMED_CONTRIBUTOR} via`);
    expect(
      attributionLine("S", [
        { id: "u2", name: null, instrument: "Bass" },
        { id: "u3", name: " ", instrument: "Drums" },
        { id: "u3", name: null, instrument: "Piano" },
      ])
    ).toContain("by 2 unnamed contributors via");
  });

  it("trims the title, falls back to Untitled, and uses typographic quotes", () => {
    expect(attributionLine("  My \"Best\" Song ", [])).toMatch(/^“My "Best" Song” by Cybermusic contributors via/);
    expect(attributionLine("   ", [])).toMatch(/^“Untitled” by/);
  });
});

describe("licenceMetadata", () => {
  it("carries the licence id, url, version, attribution and contributors", () => {
    const meta = licenceMetadata("S", [
      { id: "u1", name: "Ada", instrument: "Bass" },
      { id: DELETED_USER_ID, name: null, instrument: "Piano" },
      { id: "u3", name: null, instrument: "Drums" },
      { id: "u4", name: "Ben", nameRemoved: true, instrument: "Vocals" },
    ]);
    expect(meta.license).toBe("CC-BY-4.0");
    expect(meta.license_url).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(meta.license_version).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(meta.attribution).toContain("Ada (Bass)");
    expect(meta.contributors).toEqual([
      { name: "Ada", instrument: "Bass" },
      { name: ANONYMOUS_CONTRIBUTOR, instrument: "Piano" },
      { name: UNNAMED_CONTRIBUTOR, instrument: "Drums" },
      { name: ANONYMOUS_CONTRIBUTOR, instrument: "Vocals" },
    ]);
  });

  it("merges into existing song metadata without overwriting its traits", () => {
    const base = {
      name: "S",
      attributes: [
        { trait_type: "BPM", value: 120 },
        { trait_type: "Tracks", value: 2 },
      ],
    };
    const merged = {
      ...base,
      ...licenceMetadata("S", []),
      attributes: [...base.attributes, licenceAttribute()],
    };
    expect(merged.attributes).toEqual([
      { trait_type: "BPM", value: 120 },
      { trait_type: "Tracks", value: 2 },
      { trait_type: "License", value: "CC BY 4.0" },
    ]);
    expect(merged.license).toBe("CC-BY-4.0");
  });
});
