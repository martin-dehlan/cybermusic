import { describe, it, expect } from "vitest";
import { attributionLine, licenceMetadata, CONTRIBUTION_LICENCE, ANONYMOUS_CONTRIBUTOR } from "./licence";

describe("attributionLine", () => {
  it("credits each person once with their instruments, and names the licence", () => {
    const line = attributionLine("Night Drive", [
      { name: "Ada", instrument: "Bass" },
      { name: "Ben", instrument: "Drums" },
      { name: "Ada", instrument: "Vocals" },
    ]);
    expect(line).toBe(
      `"Night Drive" by Ada (Bass, Vocals), Ben (Drums) via Cybermusic, licensed under CC BY 4.0 (${CONTRIBUTION_LICENCE.url})`
    );
  });

  it("keeps anonymised contributors as a count, never by name", () => {
    expect(attributionLine("S", [{ name: "Ada", instrument: "Bass" }, { name: null, instrument: "Drums" }])).toContain(
      `Ada (Bass), ${ANONYMOUS_CONTRIBUTOR} via`
    );
    expect(attributionLine("S", [{ name: null, instrument: "Bass" }, { name: " ", instrument: "Drums" }])).toContain(
      "by 2 former contributors via"
    );
  });

  it("falls back to a generic credit when there are no contributors", () => {
    expect(attributionLine("S", [])).toContain("by Cybermusic contributors via");
  });
});

describe("licenceMetadata", () => {
  it("carries the licence id, url, attribution, version and a License trait", () => {
    const meta = licenceMetadata("S", [{ name: "Ada", instrument: "Bass" }, { name: null, instrument: "Piano" }]);
    expect(meta.license).toBe("CC-BY-4.0");
    expect(meta.license_url).toBe("https://creativecommons.org/licenses/by/4.0/");
    expect(meta.attribution).toContain("Ada (Bass)");
    expect(meta.contributors).toEqual([
      { name: "Ada", instrument: "Bass" },
      { name: ANONYMOUS_CONTRIBUTOR, instrument: "Piano" },
    ]);
    expect(meta.licence_version).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(meta.attributes).toEqual([{ trait_type: "License", value: "CC BY 4.0" }]);
  });
});
