import { mockAllowed } from "@/features/storage/server/pinata";
import { mockFileByCid } from "@/features/storage/server/pinata-mock";

type Ctx = { params: Promise<{ cid: string }> };

/** Dev/e2e stand-in for the IPFS gateway: serves files the Pinata mock received. */
export async function GET(_req: Request, { params }: Ctx) {
  if (!mockAllowed()) return new Response("Not found", { status: 404 });
  const { cid } = await params;
  const file = mockFileByCid(cid);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.bytes as BodyInit, {
    headers: {
      "Content-Type": file.mime_type,
      "Content-Length": String(file.size),
      // Content-addressed: the bytes for a CID never change.
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
