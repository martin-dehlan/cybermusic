import { describe, it, expect } from "vitest";
import {
  attributionLine,
  licenceAttribute,
  licenceMetadata,
  CONTRIBUTION_LICENCE,
  ANONYMOUS_CONTRIBUTOR,
} from "./licence";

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

  it("keeps anonymised contributors as a count of accounts, never by name", () => {
    expect(
      attributionLine("S", [
        { id: "u1", name: "Ada", instrument: "Bass" },
        { id: "u2", name: null, instrument: "Drums" },
      ])
    ).toContain(`Ada (Bass), ${ANONYMOUS_CONTRIBUTOR} via`);
    expect(
      attributionLine("S", [
        { id: "u2", name: null, instrument: "Bass" },
        { id: "u3", name: " ", instrument: "Drums" },
        { id: "u3", name: null, instrument: "Piano" },
      ])
    ).toContain("by 2 former contributors via");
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
      { id: "u2", name: null, instrument: "Piano" },
    ]);
    expect(meta.license).toBe("CC-BY-4.0");
    expect(meta.license_url).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(meta.license_version).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(meta.attribution).toContain("Ada (Bass)");
    expect(meta.contributors).toEqual([
      { name: "Ada", instrument: "Bass" },
      { name: ANONYMOUS_CONTRIBUTOR, instrument: "Piano" },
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
