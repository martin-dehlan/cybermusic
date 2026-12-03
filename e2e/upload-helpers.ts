import { expect, type APIRequestContext } from "@playwright/test";

/** Upload bytes through the real three-step flow (Pinata mock in e2e); returns the gateway URL. */
export async function uploadAudio(
  request: APIRequestContext,
  auth: Record<string, string>,
  bytes: Buffer = Buffer.from(`e2e-audio-${Date.now()}-${Math.random()}`)
): Promise<{ url: string; cid: string; uploadId: string; fileId: string }> {
  return uploadKind(request, auth, "audio", "audio/webm", "take.webm", bytes);
}

/** An NFT metadata JSON upload, as the mint flow makes it. */
export async function uploadMetadata(request: APIRequestContext, auth: Record<string, string>) {
  const bytes = Buffer.from(JSON.stringify({ name: `e2e-${Date.now()}-${Math.random()}` }));
  return uploadKind(request, auth, "metadata", "application/json", "metadata.json", bytes);
}

async function uploadKind(
  request: APIRequestContext,
  auth: Record<string, string>,
  kind: string,
  mimeType: string,
  name: string,
  bytes: Buffer
): Promise<{ url: string; cid: string; uploadId: string; fileId: string }> {
  const sign = await request.post("/api/uploads", {
    headers: auth,
    data: { kind, mimeType, size: bytes.length },
  });
  expect(sign.status()).toBe(201);
  const ticket = (await sign.json()) as { uploadId: string; url: string; fields: Record<string, string> };
  const put = await request.post(ticket.url, {
    multipart: { ...ticket.fields, file: { name, mimeType, buffer: bytes } },
  });
  expect(put.status()).toBe(200);
  const { data } = (await put.json()) as { data: { id: string } };
  const done = await request.post(`/api/uploads/${ticket.uploadId}/complete`, {
    headers: auth,
    data: { fileId: data.id },
  });
  expect(done.status()).toBe(200);
  const result = (await done.json()) as { url: string; cid: string };
  return { ...result, uploadId: ticket.uploadId, fileId: data.id };
}
