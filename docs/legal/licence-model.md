# Licence model (M6.1, #40)

> **Draft for the owner's legal check.** Written by the project, not by a lawyer. Nothing here is
> legal advice. The user-facing wording lives in `src/lib/licence.ts`. The upload UI (M6.2),
> NFT metadata (M5) and the ToS (M6.6) import it from there, so a change happens in one place.
> Bump `LICENCE_VERSION` when the wording changes, because tracks record which version they were
> uploaded under.

## In one paragraph

You keep the copyright in everything you upload. By uploading, you let Cybermusic host it, play
it, convert it and mix it with the other tracks of the song. A track you add to a song is a
contribution, and contributions are licensed to everyone under **CC BY 4.0**: anyone may reuse
them, commercially too, as long as they credit the contributors. A minted song carries that same
licence in its metadata. Owning the NFT does not transfer copyright.

## 1. Your uploads: copyright stays with you

- Uploading transfers no ownership. Cybermusic gets a **non-exclusive, worldwide, royalty-free
  licence** to store, pin to IPFS, stream, transcode and compress, show, and mix the upload with
  the other tracks of its song. It may also produce mixdowns and stems for the song's
  collaborators. This licence exists only to run the service.
- It ends when you delete the upload (M3.4 unpins it), with two exceptions you are told about
  before you upload:
  - **IPFS:** copies that other IPFS nodes or gateways already hold can persist outside our
    control (M3.4 says so in the UI).
  - **Minted songs:** the token's metadata points at the audio permanently. Deleting your
    account anonymises your credit, but it can't change a token that already exists.

## 2. Contributions to songs: CC BY 4.0

- **When it applies:** every track added to a song is a contribution, from the moment it is
  uploaded. Songs on Cybermusic are collaborative by design, so there is no private-track mode
  that could be confused with it.
- **What it means:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) lets *anyone*
  (collaborators, listeners, people off the platform) copy, remix and use the track, including
  commercially, as long as they credit the contributors, link the licence and say if they
  changed it.
- **It can't be revoked.** CC licences are irrevocable for copies already shared. Deleting a
  track stops Cybermusic from distributing it, but it does not withdraw the licence from people
  who already have a copy. The upload confirmation (M6.2) states this plainly.
- **Attribution:** the format is built by `attributionLine()`: `"<Song>" by <Name> (<Instrument>), … via Cybermusic, licensed under CC BY 4.0`.
  CC BY 4.0 §3(a)(3) lets a contributor ask for their name to be removed. Account deletion (M1.5)
  uses that: the credit becomes "a former contributor".
- Only CC BY 4.0 is offered. NC/ND variants would block remixing and minting, which is the core
  of the product.

## 3. Minted songs carry the licence

- The mint metadata (M5) includes `license: "CC-BY-4.0"`, `license_url`, the attribution line,
  the list of contributors and a `License` attribute (`licenceMetadata()`).
- The token is a collectible that points at the song. Holding it grants **no copyright and no
  exclusive rights**. Everyone already has the CC BY rights. The mint UI and the ToS say so.
- Testnet only (Base Sepolia): tokens have no monetary value.

## 4. What may not be uploaded

Material you don't hold all rights to: other people's recordings, samples, beats or loops whose
licence doesn't allow CC BY redistribution, or a cover of someone else's composition. The upload
needs an explicit rights confirmation (M6.2, text `RIGHTS_CONFIRMATION`), stored with a timestamp
and the licence version. Reports and takedowns: M6.3, M6.4, M6.5.

## Open questions for the owner

1. **Collecting societies:** members of one (e.g. GEMA) may have assigned the rights needed for
   CC BY to that society. Should the rights confirmation also cover this ("I am not bound by a
   collecting-society agreement that conflicts with CC BY"), or should it be left to the ToS?
2. **Minimum age** for uploading and accepting a licence (ToS, M6.6).
3. **Legal review** of this page and the strings in `src/lib/licence.ts` before production.
