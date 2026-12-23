import { DELETED_USER_ID } from "./deleted-user";

/**
 * The licence model (docs/legal/licence-model.md) as the strings and metadata the app uses.
 * The single source for the upload UI (M6.2), NFT metadata (M5) and the ToS (M6.6).
 * Draft wording pending the owner's legal check; bump LICENCE_VERSION when the text changes.
 */

/** Stored with every rights confirmation (M6.2), so we know which wording a track was uploaded under. */
export const LICENCE_VERSION = "2026-12-23.draft";

export const CONTRIBUTION_LICENCE = {
  id: "CC-BY-4.0", // SPDX
  shortName: "CC BY 4.0",
  name: "Creative Commons Attribution 4.0 International",
  url: "https://creativecommons.org/licenses/by/4.0/",
} as const;

/** Shown next to the upload button and in the ToS summary. */
export const UPLOAD_LICENCE_SUMMARY =
  "You keep the copyright. Your track is shared under CC BY 4.0: anyone, Cybermusic included, may use, remix and share it, also commercially, if they credit you. " +
  "If the song is minted, its title, your name and the audio links are written into the token for good.";

/** The checkbox the upload requires (M6.2). Plain language: it is the user's legal statement. */
export const RIGHTS_CONFIRMATION =
  "I wrote and recorded this myself, or I hold all rights to both the composition and the recording " +
  "(no covers, samples or recordings I don't have rights to). I license it under CC BY 4.0. " +
  "I understand this can't be withdrawn: copies others hold, copies on IPFS, forks and minted tokens can remain after the track is deleted. " +
  "Once the song is prepared for minting, its tracks can't be deleted or replaced.";

/** Shown in the mint flow (M5) and the ToS. */
export const MINT_LICENCE_NOTE =
  "The token is a collectible that points at this song. It doesn't transfer copyright: the song stays CC BY 4.0 for everyone.";

/** Credit used when a contributor asked for removal or deleted their account (CC BY 4.0 §3(a)(3)). */
export const ANONYMOUS_CONTRIBUTOR = "a former contributor";

/** Credit for an active account without a display name (wallet and email sign-ins start without one). */
export const UNNAMED_CONTRIBUTOR = "an unnamed contributor";

const UNTITLED = "Untitled";

export interface Contributor {
  /** Stable account id: credits are grouped by it, never by display name. */
  id: string;
  /** Display name; null when the account has not set one. */
  name: string | null;
  /** The contributor asked for their name to be removed. Deleted accounts need no flag. */
  nameRemoved?: boolean;
  instrument: string;
}

const isFormer = (c: Contributor) => c.nameRemoved === true || c.id === DELETED_USER_ID;

function creditList(contributors: readonly Contributor[]): string {
  // One credit per account; several instruments by one person are joined.
  const byId = new Map<string, { name: string; instruments: string[] }>();
  const unnamed = new Set<string>();
  let formerTracks = 0;
  for (const c of contributors) {
    const name = c.name?.trim();
    if (isFormer(c)) {
      formerTracks++;
    } else if (!name) {
      unnamed.add(c.id);
    } else {
      const entry = byId.get(c.id) ?? { name, instruments: [] };
      if (!entry.instruments.includes(c.instrument)) entry.instruments.push(c.instrument);
      byId.set(c.id, entry);
    }
  }
  const credits = [...byId.values()].map((e) => `${e.name} (${e.instruments.join(", ")})`);
  if (unnamed.size === 1) credits.push(UNNAMED_CONTRIBUTOR);
  if (unnamed.size > 1) credits.push(`${unnamed.size} unnamed contributors`);
  // All deleted accounts share one id, so two tracks can be one person or two: no count.
  if (formerTracks === 1) credits.push(ANONYMOUS_CONTRIBUTOR);
  if (formerTracks > 1) credits.push("one or more former contributors");
  return credits.length ? credits.join(", ") : "Cybermusic contributors";
}

/** The attribution CC BY asks for: title, creators, licence. */
export function attributionLine(songName: string, contributors: readonly Contributor[]): string {
  const title = songName.trim() || UNTITLED;
  return `“${title}” by ${creditList(contributors)} via Cybermusic, licensed under ${CONTRIBUTION_LICENCE.shortName} (${CONTRIBUTION_LICENCE.url})`;
}

/** The `License` trait. Append it to the metadata's existing `attributes` array; don't replace that array. */
export function licenceAttribute() {
  return { trait_type: "License", value: CONTRIBUTION_LICENCE.shortName };
}

/**
 * Licence fields to spread into a song's NFT metadata (M5). It has no `attributes` key, so it
 * can't overwrite the metadata's traits; add `licenceAttribute()` to those separately.
 */
export function licenceMetadata(songName: string, contributors: readonly Contributor[]) {
  return {
    license: CONTRIBUTION_LICENCE.id,
    license_url: CONTRIBUTION_LICENCE.url,
    license_version: LICENCE_VERSION,
    attribution: attributionLine(songName, contributors),
    contributors: contributors.map((c) => ({
      name: isFormer(c) ? ANONYMOUS_CONTRIBUTOR : c.name?.trim() || UNNAMED_CONTRIBUTOR,
      instrument: c.instrument,
    })),
  };
}
