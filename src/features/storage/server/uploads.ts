import type { Db } from "@/lib/db";
import { BadRequest, Conflict, Forbidden, HttpError, NotFound } from "@/lib/api-error";
import { UPLOAD_KINDS, baseMime, type CreateUploadInput, type UploadKind, type UploadResult, type UploadTicket } from "../schemas";
import { uploadFileName, type PinataClient } from "./pinata";
import { checkBudget, reserveUpload, RESERVATION_SECONDS_AFTER_EXPIRY, UPLOAD_URL_TTL_SECONDS } from "./quota";
import { sweepUserUploads } from "./unpin";
import { DELETED_USER_ID } from "@/lib/deleted-user";

export { UPLOAD_URL_TTL_SECONDS };
/** After the URL expires, the upload may still be finishing: allow completion a bit longer. */
const COMPLETE_GRACE_SECONDS = RESERVATION_SECONDS_AFTER_EXPIRY;

const nowSeconds = () => Math.floor(Date.now() / 1000);

interface UploadRow {
  id: string;
  user_id: string;
  kind: string;
  max_bytes: number;
  status: string;
  file_id: string | null;
  cid: string | null;
  size: number | null;
  expires_at: number;
}

/**
 * Step 1: check quota and budget, record the intent, and sign a URL that only takes this
 * kind of file and no more bytes than declared (so the declared size is what we reserve).
 */
export async function createUpload(
  db: Db,
  pinata: PinataClient,
  userId: string,
  input: CreateUploadInput,
  now = nowSeconds()
): Promise<UploadTicket> {
  const rule = UPLOAD_KINDS[input.kind];
  const uploadId = crypto.randomUUID();
  const expiresAt = now + UPLOAD_URL_TTL_SECONDS;
  const maxBytes = input.size; // the schema caps it at rule.maxBytes

  // Free what this user no longer uses (failed unpins, never-attached uploads) before counting.
  await sweepUserUploads(db, pinata, userId, now).catch(() => {});
  // Deleted accounts never upload again: retry their failed unpins here, a couple at a time.
  await sweepUserUploads(db, pinata, DELETED_USER_ID, now, 2).catch(() => {});
  await checkBudget(db, maxBytes, now);
  const reserved = await reserveUpload(
    db,
    { id: uploadId, userId, kind: input.kind, mimeType: input.mimeType, maxBytes, expiresAt },
    now
  );
  if (!reserved) throw new HttpError(413, "Storage quota reached.");

  try {
    const { url, fields } = await pinata.signUpload({
      uploadId,
      maxBytes,
      mimeTypes: rule.mimeTypes,
      expiresIn: UPLOAD_URL_TTL_SECONDS,
      now,
    });
    return { uploadId, url, fields, expiresAt };
  } catch (err) {
    // No URL, no upload: give the reservation back.
    await db.run("DELETE FROM uploads WHERE id = ? AND status = 'pending'", uploadId);
    throw err;
  }
}

/**
 * Step 2: the browser reports the Pinata file id. We never trust the client's cid or size:
 * the server asks Pinata, checks the file was made with this upload's signed URL, and
 * records what Pinata says. Idempotent for the same file.
 */
export async function completeUpload(
  db: Db,
  pinata: PinataClient,
  userId: string,
  uploadId: string,
  fileId: string,
  now = nowSeconds()
): Promise<UploadResult> {
  const row = await db.first<UploadRow>("SELECT * FROM uploads WHERE id = ?", uploadId);
  // Someone else's upload id looks the same as a missing one: no probing.
  if (!row || row.user_id !== userId) throw NotFound("Upload not found");

  if (row.status === "complete") {
    if (row.file_id !== fileId || !row.cid || row.size == null) throw Conflict("Upload already completed");
    return { cid: row.cid, url: pinata.gatewayUrl(row.cid), size: row.size };
  }
  if (now >= row.expires_at + COMPLETE_GRACE_SECONDS) throw new HttpError(410, "Upload expired");

  const file = await pinata.getFile(fileId);
  if (!file) throw BadRequest("File not found on IPFS");
  const boundToThisUpload = file.keyvalues?.upload === uploadId || file.name === uploadFileName(uploadId);
  if (!boundToThisUpload) throw Forbidden("File does not belong to this upload");
  if (!(file.size > 0) || file.size > row.max_bytes) throw BadRequest("File size not allowed");
  // Pinata enforced the type at upload; check again, it is cheap and the gateway serves this type.
  const allowed = UPLOAD_KINDS[row.kind as UploadKind]?.mimeTypes as readonly string[] | undefined;
  if (!allowed?.includes(baseMime(file.mime_type ?? ""))) throw BadRequest("File type not allowed");

  // Guarded update: a concurrent complete or another upload claiming the same file loses.
  try {
    const { changes } = await db.run(
      "UPDATE uploads SET status = 'complete', file_id = ?, cid = ?, size = ?, completed_at = ? WHERE id = ? AND status = 'pending'",
      file.id,
      file.cid,
      file.size,
      now,
      uploadId
    );
    if (changes === 0) return completeUpload(db, pinata, userId, uploadId, fileId, now);
  } catch (err) {
    if (err instanceof Error && /UNIQUE/i.test(err.message)) throw Conflict("File already recorded");
    throw err;
  }

  return { cid: file.cid, url: pinata.gatewayUrl(file.cid), size: file.size };
}
