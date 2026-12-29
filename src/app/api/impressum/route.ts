import { NextResponse } from "next/server";
import { HttpError, withErrors } from "@/lib/api-error";
import { readImpressum } from "@/features/legal/server/impressum";

// Read per request: a build must never bake the name and address in, or miss them.
export const dynamic = "force-dynamic";

/** Who runs the site (M6.6). Public by law; not in git, so the static page fetches it here. */
export const GET = withErrors(() => {
  const impressum = readImpressum();
  if (!impressum) throw new HttpError(503, "IMPRESSUM_NAME and IMPRESSUM_ADDRESS are not set");
  return NextResponse.json(impressum, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
});
