import { NextResponse } from "next/server";
import { mockAllowed } from "@/features/storage/server/pinata";
import { MockUploadError, mockReceive, verifyMockToken } from "@/features/storage/server/pinata-mock";

/**
 * Dev/e2e stand-in for a Pinata signed upload URL. 404 in production or when a real
 * PINATA_JWT is set. No session needed, like the real signed URL: the token is the permission.
 */
export async function POST(req: Request) {
  if (!mockAllowed()) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const token = new URL(req.url).searchParams.get("t") ?? "";
  const claims = await verifyMockToken(token);
  if (!claims) return NextResponse.json({ error: "Invalid or expired upload URL" }, { status: 401 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data" }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof Blob)) return NextResponse.json({ error: "No file provided" }, { status: 400 });

  try {
    const data = await mockReceive(claims, file);
    return NextResponse.json({ data });
  } catch (err) {
    if (err instanceof MockUploadError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
