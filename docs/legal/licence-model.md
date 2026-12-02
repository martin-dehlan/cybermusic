# Licence model (M6.1, #40)

> **Draft for the owner's legal check.** Written by the project, not by a lawyer. Nothing here is
> legal advice. The user-facing wording lives in `src/lib/licence.ts`. The upload UI (M6.2),
> NFT metadata (M5) and the ToS (M6.6) import it from there, so a change happens in one place.
> Bump `LICENCE_VERSION` when the wording changes, because tracks record which version they were
> uploaded under.

## In one paragraph

You keep the copyright in everything you upload. A track you add to a song is a contribution,
and contributions are licensed to everyone under **CC BY 4.0**: anyone may copy, remix and use
them, commercially too, as long as they credit the contributors. That includes Cybermusic, which
uses those rights to host, play, convert and mix your track with the song's other tracks. A
minted song carries the same licence in its metadata. Owning the NFT does not transfer copyright.

## 1. Your uploads: copyright stays with you

- Uploading transfers no ownership. Every upload is a contribution to a song (section 2), so
  Cybermusic's rights come from the same CC BY 4.0 licence as everyone else's. No separate,
  wider licence is taken.
- **Deleting a track** makes Cybermusic **stop distributing** it: the track leaves the song, and
  its file is unpinned (M3.4). Cybermusic keeps the CC BY rights, like anyone else, but chooses
  not to use them after a deletion. You are told before you upload (`UPLOAD_LICENCE_SUMMARY`,
  `RIGHTS_CONFIRMATION`) that some copies can't be recalled:
  - **IPFS:** copies that other IPFS nodes or gateways already hold can persist outside our
    control (M3.4 says so in the UI).
  - **Forks:** a fork that reuses the same file keeps it pinned and playable. Under CC BY, the
    forker is allowed to do that.
  - **Minted songs:** the token's metadata permanently lists the song's title, the contributors'
    names and links to the audio. The token can't be changed. Today, deleting a minted song's
    track would still unpin its stem; #79 fixes that, so a token's audio stays reachable.

## 2. Contributions to songs: CC BY 4.0

- **When it applies:** every track added to a song is a contribution, from the moment it is
  uploaded. Songs on Cybermusic are collaborative by design, so there is no private-track mode
  that could be confused with it.
- **What it means:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) lets *anyone*
  (collaborators, listeners, people off the platform) copy, remix and use the track, including
  commercially, as long as they credit the contributors, link the licence and say if they
  changed it.
- **It can't be withdrawn.** The licence stays with the work. Anyone who holds a copy, now or
  later (for example one still on IPFS), may keep using it under CC BY 4.0. The upload
  confirmation (M6.2) states this plainly.
- **Attribution:** the format is built by `attributionLine()`: `“<Song>” by <Name> (<Instrument>), … via Cybermusic, licensed under CC BY 4.0`.
  Credits are grouped per contributor (account), not per display name. CC BY 4.0 §3(a)(3) lets a
  contributor ask for their name to be removed "to the extent reasonably practicable". Their
  credit then reads "a former contributor" (`ANONYMOUS_CONTRIBUTOR`); how to ask is an open
  question below.
- Only CC BY 4.0 is offered. NC/ND variants would block remixing and minting, which is the core
  of the product.

## 3. Minted songs carry the licence

- The mint metadata (M5) gains `license: "CC-BY-4.0"` (an SPDX id), `license_url`, the
  attribution line, the contributors and `license_version` (`licenceMetadata()`). It also gains a
  `License` trait, which goes **into the existing `attributes` array** next to BPM, Duration and
  Tracks (`licenceAttribute()`; see the test).
- The token is a collectible that points at the song. Holding it grants **no copyright and no
  exclusive rights**: everyone already has the CC BY rights. The mint UI and the ToS say so
  (`MINT_LICENCE_NOTE`).
- Testnet only (Base Sepolia): tokens have no monetary value.

## 4. What may not be uploaded

Material you don't hold all rights to. That covers both the **composition** (melody, lyrics) and
the **recording**:
- other people's recordings, samples, beats or loops whose licence doesn't allow CC BY
  redistribution;
- a cover of someone else's song, even if you recorded it yourself.

The upload needs an explicit rights confirmation (M6.2, text `RIGHTS_CONFIRMATION`), stored with
a timestamp and `LICENCE_VERSION`. Reports and takedowns: M6.3, M6.4, M6.5.

## Open questions for the owner

1. **Collecting societies:** members of one (e.g. GEMA) may have assigned the rights needed for
   CC BY to that society. Should the rights confirmation also cover this ("I am not bound by a
   collecting-society agreement that conflicts with CC BY"), or should it be left to the ToS?
2. **Account deletion and name removal** (M1.5, #12): when an account is deleted, do its tracks
   stay in shared songs with an anonymised credit, or are they deleted? Today the storage code
   (`releaseUserUploads`) assumes they are deleted. And how does someone ask for their name to be
   removed without deleting the account?
3. **Cover images:** who holds the rights to a song's cover image? The default covers come from
   Pinata URLs in `src/app/api/songs/route.ts`, and a top-level `license` in the metadata would
   read as covering the image too.
4. **Mixdowns:** is a mixdown of several CC BY tracks (made by the app or the minter) an
   "adapted material" under CC BY, and does it need its own "changes were made" note?
5. **Minimum age** for uploading and accepting a licence (ToS, M6.6).
6. **Legal review** of this page and the strings in `src/lib/licence.ts` before production.
