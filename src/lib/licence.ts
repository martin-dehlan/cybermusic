/**
 * The licence model (docs/legal/licence-model.md) as the strings and metadata the app uses.
 * The single source for the upload UI (M6.2), NFT metadata (M5) and the ToS (M6.6).
 * Draft wording pending the owner's legal check; bump LICENCE_VERSION when the text changes.
 */

/** Stored with every rights confirmation (M6.2), so we know which wording a track was uploaded under. */
export const LICENCE_VERSION = "2026-12-02.draft";

export const CONTRIBUTION_LICENCE = {
  id: "CC-BY-4.0",
  shortName: "CC BY 4.0",
  name: "Creative Commons Attribution 4.0 International",
  url: "https://creativecommons.org/licenses/by/4.0/",
} as const;

/** Shown next to the upload button and in the ToS summary. */
export const UPLOAD_LICENCE_SUMMARY =
  "You keep the copyright. Your track is shared under CC BY 4.0: anyone may reuse it, also commercially, if they credit you. " +
  "Cybermusic may host, stream, convert and mix it with this song's other tracks.";

/** The checkbox the upload requires (M6.2). Plain language: it is the user's legal statement. */
export const RIGHTS_CONFIRMATION =
  "I recorded this myself or hold all rights to it (no samples or recordings I don't have rights to), " +
  "and I license it under CC BY 4.0. I understand this can't be withdrawn for copies others already have, " +
  "and that copies on IPFS can persist after I delete it.";

/** Shown in the mint flow (M5) and the ToS. */
export const MINT_LICENCE_NOTE =
  "The token is a collectible that points at this song. It doesn't transfer copyright: the song stays CC BY 4.0 for everyone.";

/** Credit used when a contributor asked for removal or deleted their account (CC BY 4.0 §3(a)(3)). */
export const ANONYMOUS_CONTRIBUTOR = "a former contributor";

export interface Contributor {
  /** Display name; null when the contributor is anonymised. */
  name: string | null;
  instrument: string;
}

function creditList(contributors: readonly Contributor[]): string {
  // One credit per person; several instruments by one person are joined.
  const byName = new Map<string, string[]>();
  let anonymous = 0;
  for (const c of contributors) {
    const name = c.name?.trim();
    if (!name) {
      anonymous += 1;
      continue;
    }
    const list = byName.get(name) ?? [];
    if (!list.includes(c.instrument)) list.push(c.instrument);
    byName.set(name, list);
  }
  const credits = [...byName].map(([name, instruments]) => `${name} (${instruments.join(", ")})`);
  if (anonymous === 1) credits.push(ANONYMOUS_CONTRIBUTOR);
  if (anonymous > 1) credits.push(`${anonymous} former contributors`);
  return credits.length ? credits.join(", ") : "Cybermusic contributors";
}

/** The attribution CC BY asks for: title, creators, licence. */
export function attributionLine(songName: string, contributors: readonly Contributor[]): string {
  return `"${songName}" by ${creditList(contributors)} via Cybermusic, licensed under ${CONTRIBUTION_LICENCE.shortName} (${CONTRIBUTION_LICENCE.url})`;
}

/** Licence fields merged into a song's NFT metadata (M5). */
export function licenceMetadata(songName: string, contributors: readonly Contributor[]) {
  return {
    license: CONTRIBUTION_LICENCE.id,
    license_url: CONTRIBUTION_LICENCE.url,
    attribution: attributionLine(songName, contributors),
    contributors: contributors.map((c) => ({ name: c.name?.trim() || ANONYMOUS_CONTRIBUTOR, instrument: c.instrument })),
    licence_version: LICENCE_VERSION,
    attributes: [{ trait_type: "License", value: CONTRIBUTION_LICENCE.shortName }],
  };
}
