import type { ZodType } from "zod";
import type { NextRequest } from "next/server";
import { HttpError } from "./api-error";

export async function parseJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const raw = await req.json();
  return schema.parse(raw);
}

export function parseQuery<T>(req: NextRequest, schema: ZodType<T>): T {
  const obj: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((v, k) => {
    obj[k] = v;
  });
  return schema.parse(obj);
}

/**
 * parseJson for routes anyone may call: JSON only, and reading stops at `maxBytes`, whatever the
 * Content-Length header says.
 */
export async function parseSmallJson<T>(req: Request, schema: ZodType<T>, maxBytes: number): Promise<T> {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new HttpError(415, "Send JSON");
  }
  const decoder = new TextDecoder();
  const reader = req.body?.getReader();
  let raw = "";
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new HttpError(413, "Too long");
    }
    raw += decoder.decode(value, { stream: true });
  }
  return schema.parse(JSON.parse(raw + decoder.decode()));
}
