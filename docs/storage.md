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
2. Put the JWT in `.env.local` locally, and as the Worker secret `PINATA_JWT` (M8.3).
3. Optional: set `PINATA_GATEWAY_URL` to a dedicated gateway. M3.5 (#27) decides the gateway.
4. Check once with a real upload. The docs don't confirm two points, and the code covers
   both: whether keyvalues set at signing reach the file (if not, the code falls back to
   matching the file name), and whether CORS allows the app's origin.
