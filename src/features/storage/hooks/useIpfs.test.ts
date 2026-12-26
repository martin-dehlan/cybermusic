import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const prepareAudio = vi.fn();
vi.mock("../audio/prepare-audio", () => ({ prepareAudio: (f: Blob) => prepareAudio(f) }));

import { StorageFull, uploadToIpfs } from "./useIpfs";

type Call = { url: string; init?: RequestInit };

function stubFetch(calls: Call[]) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (u === "/api/uploads")
      return Response.json(
        { uploadId: "u1", url: "https://up.example/signed", fields: { network: "public" }, expiresAt: 0 },
        { status: 201 }
      );
    if (u === "https://up.example/signed") return Response.json({ data: { id: "file-1" } });
    if (u === "/api/uploads/u1/complete") return Response.json({ cid: "bafy", url: "https://gw/ipfs/bafy", size: 3 });
    return new Response("nope", { status: 404 });
  });
}

describe("uploadToIpfs", () => {
  let calls: Call[];
  beforeEach(() => {
    calls = [];
    prepareAudio.mockReset();
    vi.stubGlobal("fetch", stubFetch(calls));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("uploads the compressed audio as .webm and signs for its real size and type", async () => {
    const encoded = new Blob([new Uint8Array(3)], { type: "audio/webm" });
    prepareAudio.mockResolvedValue({ blob: encoded, durationSeconds: 1, compressed: true });

    const res = await uploadToIpfs(new File([new Uint8Array(100)], "take one.mp3", { type: "audio/mpeg" }));
    expect(res.cid).toBe("bafy");

    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ kind: "audio", mimeType: "audio/webm", size: 3 });
    const form = calls[1].init?.body as FormData;
    const sent = form.get("file") as File;
    expect(sent.name).toBe("take one.webm");
    expect(sent.type).toBe("audio/webm");
    expect(form.get("network")).toBe("public");
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ fileId: "file-1" });
  });

  it("does not run audio preparation for images or metadata", async () => {
    await uploadToIpfs(new File(["{}"], "metadata.json", { type: "application/json" }));
    await uploadToIpfs(new File([new Uint8Array(4)], "cover.png", { type: "image/png" }));
    expect(prepareAudio).not.toHaveBeenCalled();
    expect((calls[1].init?.body as FormData).get("file")).toMatchObject({ name: "metadata.json" });
  });

  it("says when the storage quota is full, so the user is not told to try again", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "Storage quota reached." }, { status: 413 }));
    const upload = uploadToIpfs(new File([new Uint8Array(4)], "cover.png", { type: "image/png" }));
    await expect(upload).rejects.toBeInstanceOf(StorageFull);
    await expect(upload).rejects.toThrow("Storage quota reached.");
  });

  it("rejects unknown types before any request", async () => {
    await expect(uploadToIpfs(new File(["<b>"], "x.html", { type: "text/html" }))).rejects.toThrow(/Unsupported/);
    expect(calls).toHaveLength(0);
  });
});
