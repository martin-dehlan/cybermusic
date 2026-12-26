"use client";

import { useState, useCallback } from "react";
import { prepareAudio } from "../audio/prepare-audio";
import { baseMime, uploadProblem, type UploadKind, type UploadResult, type UploadTicket } from "../schemas";

export type { UploadResult };

/** The user's storage quota is full: trying again can't help. The message is meant for them. */
export class StorageFull extends Error {}

function kindFor(mime: string): UploadKind | null {
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/json") return "metadata";
  return null;
}

async function errorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error || `${fallback} (${res.status})`;
}

/**
 * Upload to IPFS without the file passing through our server:
 * 1. ask the API for a short-lived signed URL, 2. POST the file straight to Pinata,
 * 3. report the Pinata file id so the API can check and record it.
 */
export async function uploadToIpfs(input: Blob): Promise<UploadResult> {
  const kind = kindFor(baseMime(input.type));
  if (!kind) throw new Error(`Unsupported file type: ${input.type || "unknown"}`);
  // Audio: check duration and decodability, compress to Opus/WebM (#24).
  const file = kind === "audio" ? (await prepareAudio(input)).blob : input;
  const mimeType = baseMime(file.type);
  const problem = uploadProblem(kind, mimeType, file.size);
  if (problem) throw new Error(problem);

  const signRes = await fetch("/api/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, mimeType, size: file.size }),
  });
  if (signRes.status === 413) throw new StorageFull(await errorMessage(signRes, "Storage quota reached."));
  if (!signRes.ok) throw new Error(await errorMessage(signRes, "Could not start upload"));
  const ticket = (await signRes.json()) as UploadTicket;

  // Send the plain type (no codec parameters): the signed URL allows exact types only.
  const body = new FormData();
  const original = input instanceof File ? input.name : "upload";
  const name = file === input ? original : `${original.replace(/\.[^.]+$/, "")}.webm`;
  body.append("file", new File([file], name, { type: mimeType }));
  for (const [k, v] of Object.entries(ticket.fields)) body.append(k, v);

  const putRes = await fetch(ticket.url, { method: "POST", body });
  if (!putRes.ok) throw new Error(await errorMessage(putRes, "Upload failed"));
  const uploaded = (await putRes.json()) as { data?: { id?: string } };
  const fileId = uploaded.data?.id;
  if (!fileId) throw new Error("Upload failed: no file id returned");

  const doneRes = await fetch(`/api/uploads/${ticket.uploadId}/complete`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileId }),
  });
  if (!doneRes.ok) throw new Error(await errorMessage(doneRes, "Could not finish upload"));
  return (await doneRes.json()) as UploadResult;
}

export function useIpfs() {
  const [uploading, setUploading] = useState(false);

  const uploadFile = useCallback(async (file: File | Blob): Promise<UploadResult> => {
    setUploading(true);
    try {
      return await uploadToIpfs(file);
    } finally {
      setUploading(false);
    }
  }, []);

  const uploadJson = useCallback(
    async (data: unknown): Promise<UploadResult> => {
      const file = new File([JSON.stringify(data)], "metadata.json", { type: "application/json" });
      return uploadFile(file);
    },
    [uploadFile]
  );

  return { uploading, uploadFile, uploadJson };
}
