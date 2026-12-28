# Storage (IPFS via Pinata)

Audio, cover images and NFT metadata live on IPFS, pinned with Pinata. Browsers upload
straight to Pinata. The Worker never handles the file bytes, because that would cost CPU
time on Workers Free (#23).

## Upload flow

```
browser                         API (Worker)                          Pinata
   │ POST /api/uploads {kind, mimeType, size}
   │ ──────────────────────────▶ rate limit, validate, session
   │                             insert uploads row (pending)
   │                             POST /v3/files/sign ───────────────▶ signed URL
   │ ◀── {uploadId, url, fields, expiresAt}
   │ POST url (multipart: file, network=public) ─────────────────────▶ stores, pins
   │ ◀────────────────────────────────────────── {data: {id, cid, …}}
   │ POST /api/uploads/:id/complete {fileId}
   │ ──────────────────────────▶ GET /v3/files/public/:fileId ──────▶ file + keyvalues
   │                             checks: owner, keyvalue upload == id, size ≤ cap, type in kind list
   │                             uploads row → complete (cid, size, file_id)
   │ ◀── {cid, url, size}
```

- The signed URL lasts 5 minutes and accepts only the kind's MIME types and size cap
  (`UPLOAD_KINDS` in `src/features/storage/schemas.ts`: audio 25 MB, image 5 MB, metadata
  256 KB). The API binds the upload id into the file as keyvalue `upload` and as the file
  name `cm-<uploadId>`.
- The server never takes the client's word for the CID or size. It reads them from Pinata.
  A file can only complete the upload whose URL created it, and only once (`file_id` is
  unique).
- The `uploads` table is the basis for the per-user quota (#25) and for unpinning (#26).
- Client: `useIpfs()` / `uploadToIpfs()` in `src/features/storage/hooks/useIpfs.ts`.

## Rights confirmation (M6.2, #41)

- Before a track's audio leaves the browser (picked, dropped or recorded), `RightsDialog`
  (`src/features/songs/components/`) shows the licence summary and a checkbox with the wording
  of `src/lib/licence.ts`. Cancel sends nothing.
- `PUT /api/tracks/:id/upload` needs `rightsVersion`, the `LICENCE_VERSION` the user confirmed:
  400 when it is missing, 409 when it is not the current wording (a tab from before a change).
  The track stores `rights_confirmed_at` and `rights_version` with the audio; a new take
  overwrites both. Who confirmed is not stored on its own: it is the uploader in the `uploads` row
  with that CID. `uploads.cid` is not unique, so when two people uploaded the same bytes, the rows
  alone don't say which of them confirmed.
- `POST /api/uploads` does not ask: it also signs mixes and NFT files. The app builds a mix
  from the song's tracks, but the API does not check that, and tracks from before M6.2 may be
  unconfirmed. A file can't reach a track without a confirmation, and an unused one is unpinned by
  the sweep (below).
- A failed upload puts a recorded take back into the dialog, to retry or to save a copy.

## Audio: validation and compression in the browser (#24)

The server never sees the bytes, so audio is checked in the browser before signing
(`src/features/storage/audio/prepare-audio.ts`, called by `uploadToIpfs` for every audio
upload):

- Type must be in the audio list. Inputs above 180 MB (WAV/FLAC/M4A, which may be ALAC) or 40 MB (lossy) are
  refused before decoding.
- Duration is read from the container headers first (Mediabunny), so a long file is
  refused without decoding it into memory. Then the file must decode (Web Audio
  `decodeAudioData` at 48 kHz) and last at most 10 min (`AUDIO_RULES` in `schemas.ts`).
- More than two channels are mixed down to stereo before encoding.
- Then it is encoded to Opus in WebM at 96 kbps with WebCodecs `AudioEncoder` and
  [Mediabunny](https://mediabunny.dev) (MPL-2.0, loaded on demand), about 0.7 MB per minute
  of stereo. A 30 s WAV of 5.3 MB came out at 374 KB in about 0.2 s in Chromium.
- Fresh recordings that are already Opus/WebM or Ogg at no more than 160 kbps are kept
  as they are. If the encode comes out bigger than the original, the original is kept.
- Browsers without an Opus encoder (or an encoder error) upload the original if it fits
  the 25 MB cap. Otherwise the user is told why. Rejections are `AudioRejected` errors
  with a message for the user; the DAW shows it in its toast.
- The 25 MB cap and the type list are enforced again by the signed URL. Duration is
  browser-only: a modified client can skip it, but not the size cap.

## Quota and budget (#25)

`src/features/storage/server/quota.ts`, checked when an upload is signed:

- **Per-user quota**, default 50 MB (`STORAGE_USER_QUOTA_MB`). It covers completed
  uploads plus pending ones until their URL and the 10-minute grace run out. The pending
  row is inserted only if it fits, in a single statement, so two uploads signed at the
  same moment can't both get past the limit. Over quota: 413. Deleting frees quota
  (see below).
- **The signed URL allows exactly the declared size** (`max_file_size`), so the
  reservation is binding: a client can't declare 1 KB and upload 25 MB.
- **Global budget**, default 1000 MB (`PINATA_BUDGET_MB`), the sum over all users:
  - from 80%, a warning goes to Sentry (when a DSN is set) and the log, at most once a
    day per level (`storage_alerts` table)
  - past 100%, new uploads get 507 and an error-level alert goes out
- **The budget counts only uploads made through `/api/uploads`.** Older pins and files
  pinned by hand are not in it. M8.5 watches real Pinata usage.
- **Usage API:** `GET /api/uploads/usage` returns `{usedBytes, reservedBytes, quotaBytes}`.
  `StorageMeter` shows it on the user's own profile page.
- **Track and song audio must come from the user's own uploads:**
  `PUT /api/tracks/:id/upload` and the song's `ipfs_url` in `PATCH /api/songs/:id` only
  accept a URL whose CID is one of the user's completed audio uploads. Anything else gets
  403.

## Delete = unpin (#26)

`src/features/storage/server/unpin.ts`. When a file is no longer used, it is removed from
Pinata (`DELETE /v3/files/public/:id`) and its `uploads` row is deleted, which frees the quota:

- **Track deleted:** its audio.
- **Song deleted:** its mix, cover, metadata and every track's audio. Minted songs can't
  be deleted.
- **Take replaced** (`PUT /api/tracks/:id/upload`) or **mix, cover or metadata replaced**
  (`PATCH /api/songs/:id`): the old file. Never on minted songs, because the token points
  at those files.
- **Taken down by an admin** (M6.4): nothing, unless the admin chooses to delete the files. Then a
  song's mix, cover and every track's audio, or one track's audio. The CIDs stay in the log, so
  a failed unpin can be repeated from `/admin`. Refused (409) for songs that may be minted.
- **A file still in use is kept:** if any song or track still refers to the CID (a fork
  keeps its cover, the same take on two tracks), it stays pinned. The check uses
  `instr()` on the URL columns. A false match only keeps a file. `ipfs_url` values always
  carry the exact CID of an upload (ownership check), so nothing is missed there.
- **Who owns the file doesn't matter:** a song owner deleting a track unpins the
  editor's take, and an editor's new take unpins the earlier one. That also frees the
  uploader's quota.
- **Attached vs. fresh:** an upload is marked `attached_at` when a track or song first
  uses it. Attached uploads are unpinned as soon as their last reference goes.
  Unattached ones are left alone until they are 15 minutes old (URL lifetime plus
  grace), so a just-uploaded file with the same bytes as one being released is never
  unpinned.
- **Sweep:** when a user signs a new upload, up to 5 of their unreferenced uploads are
  released first. These are failed unpins (retried here) and uploads that were never
  used and are older than 15 minutes. That frees their quota. NFT metadata uploads are never
  swept, because a token's `tokenURI` may be their only reference.
- **Songs that may be minted are frozen** (#104, `features/songs/minted.ts`): once the NFT
  metadata exists (`meta_url` set, status `meta`) a token may point at the files, because the
  mint runs in the wallet and the client only reports it afterwards. `DELETE` refuses (400);
  `PATCH` refuses (409) a new mix or cover, and any status but `meta` or `minted`; the
  metadata may be written again for a retried mint, but only as the user's own `metadata`
  upload. The metadata lists every track's audio, so the track `DELETE` and the retake `PUT`
  refuse (409) too. Once `minted`, nothing of `status`,
  `ipfs_url`, `image` or `meta_url` changes. Their files, old metadata included, are never
  unpinned.
- **Never fails the delete:** if Pinata fails or isn't configured, the delete still goes
  through. The `uploads` row stays (it still counts) until the sweep retries it, and the
  failure is logged and sent to Sentry.
- **For other lanes:**
  - account deletion (M1, #12, `src/features/account/server/delete-account.ts`): calls
    `releaseUserUploads(db, pinata, userId)` after deleting the user's songs and tracks and
    before deleting the user row. The row's ON DELETE CASCADE would drop the upload rows
    without unpinning. Files a remaining song still uses keep their row, moved to the
    placeholder account `deleted`.
  - takedown (M6.4): hide or clear the referring rows, then call `releaseCids`.
- **The UI says what unpinning means:** the delete confirmations say that we stop hosting
  the files, but content on IPFS can stay available from other copies
  (`IPFS_DELETE_NOTE`). Unpinning removes only our copy.

## Playback: gateway, caching, fallback (#27)

`src/features/storage/gateway.ts`, used by the DAW waveforms, the song-list preview, the
mixer and the exports:

- **Gateway:** `NEXT_PUBLIC_IPFS_GATEWAY`, default `https://gateway.pinata.cloud`. The
  server builds the URLs for new uploads with it, and playback rewrites every stored
  IPFS URL to it by CID. Stored URLs keep whatever host they were saved with, so
  switching gateway needs no data migration.
- **`NEXT_PUBLIC_IPFS_GATEWAY` is a build-time variable.** Next.js inlines it into the
  client and server bundles, so set it in the build environment and rebuild after
  changing it. A Worker runtime var or secret is ignored. It replaces
  `PINATA_GATEWAY_URL` from #67, which no longer exists.
- **Fallback:** `ipfs.io`, then `dweb.link`.
  - `fetchIpfs()` (exports, mixdown) moves on after an error status, a network error or
    15 s without an answer.
  - `<audio>` elements move on when the media fails to load or has no metadata after
    15 s. They resume only if they were playing, and a callback fires when every
    gateway has failed (the mixdown then fails instead of hanging).
  - The DAW engine (`AudioEngine.loadSource`, Tone.js) loads through
    `loadWithFallback`: the next gateway is tried when `ToneAudioBuffer.load` rejects
    (Tone rejects on a non-2xx answer).
  - A real Chromium check (scratch harness, not in CI), with the primary and ipfs.io
    returning 503, loaded from dweb.link for a playing `<audio>` and for a paused one
    (which stayed paused).
  - Mock URLs (`/api/storage/mock/ipfs/…`) are never rewritten.
- **Caching:** no proxy and no service worker, because files never pass through the
  Worker. On 2026-12-02, `gateway.pinata.cloud` answered with `Access-Control-Allow-Origin: *`,
  Range support (206) and `Cache-Control: public, max-age=29030400` (about 336 days), so
  the browser's HTTP cache keeps audio it has fetched. Content-addressed files never
  change, so long caching is safe.
- **The public fallbacks are best effort.** In the same check, `ipfs.io` and `dweb.link`
  answered 429 (rate limited, also CORS `*`). They help when Pinata's gateway has an
  outage, but you can't count on them.
- **Recommended for launch:** a Pinata dedicated gateway (`<name>.mypinata.cloud`, one is
  included in the free plan; check its bandwidth limits) as `NEXT_PUBLIC_IPFS_GATEWAY`.
  The shared public gateway is rate limited and not meant for production traffic.
- **Covers (`<img>`) still load from the URL as stored, with no fallback.** That is a
  follow-up for the UI lane.

## Mock (until the Pinata key exists)

If `PINATA_JWT` is unset and `NODE_ENV` is not `production`, `getPinata()` returns an
in-memory mock (`server/pinata-mock.ts`) that speaks the same protocol:

- Signed URLs point at `/api/storage/mock/upload?t=<HMAC token>`, which enforces the
  token's expiry, types and size.
- CIDs are real CIDv1 values (raw codec, sha2-256).
- `/api/storage/mock/ipfs/<cid>` stands in for the gateway.
- The files are lost when the dev server restarts. Total size is capped at 200 MB.

These mock routes carry bytes through the app server, which is why they return 404 in
production and whenever a real key is set. In production without `PINATA_JWT`, uploads
answer 503.

## Going live (owner)

1. Create a Pinata API key with the scopes `org:files:read` and `org:files:write`.
2. Put the JWT in `.env` locally, and as the Worker secret `PINATA_JWT` (M8.3).
3. Create a dedicated gateway and set `NEXT_PUBLIC_IPFS_GATEWAY` to it in the **build** environment, then rebuild (see Playback above). Check its CORS and `Cache-Control` headers, as was done for the public gateway.
4. Check once with a real upload. The docs don't confirm two points, and the code covers
   both: whether keyvalues set at signing reach the file (if not, the code falls back to
   matching the file name), and whether CORS allows the app's origin.
