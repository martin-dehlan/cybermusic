import { describe, it, expect, vi, afterEach } from "vitest";
import { attachGatewayFallback, cidFromUrl, fetchIpfs, playbackGateways, playbackUrl, playbackUrls } from "./gateway";

afterEach(() => vi.unstubAllEnvs());

describe("playback gateways", () => {
  it("uses the configured gateway first, then public fallbacks", () => {
    vi.stubEnv("NEXT_PUBLIC_IPFS_GATEWAY", "https://cm.mypinata.cloud/");
    expect(playbackGateways()).toEqual(["https://cm.mypinata.cloud", "https://ipfs.io", "https://dweb.link"]);
    expect(playbackUrl("https://gateway.pinata.cloud/ipfs/bafyA")).toBe("https://cm.mypinata.cloud/ipfs/bafyA");
  });

  it("defaults to Pinata's public gateway and does not repeat a fallback", () => {
    expect(playbackGateways()[0]).toBe("https://gateway.pinata.cloud");
    expect(playbackGateways("https://ipfs.io")).toEqual(["https://ipfs.io", "https://dweb.link"]);
  });

  it("rewrites gateway URLs and ipfs:// URIs, keeps paths, leaves the rest alone", () => {
    const gws = ["https://a", "https://b"];
    expect(playbackUrls("ipfs://bafyM/meta.json", gws)).toEqual(["https://a/ipfs/bafyM/meta.json", "https://b/ipfs/bafyM/meta.json"]);
    expect(playbackUrls("https://old.example/ipfs/QmX?filename=a.webm", gws)).toEqual(["https://a/ipfs/QmX", "https://b/ipfs/QmX"]);
    expect(playbackUrls("https://example.com/a.mp3", gws)).toEqual(["https://example.com/a.mp3"]);
    const mock = "http://localhost:3000/api/storage/mock/ipfs/bafyZ";
    expect(playbackUrls(mock, gws)).toEqual([mock]);
  });

  it("cidFromUrl", () => {
    expect(cidFromUrl("https://g/ipfs/bafy1/x")).toBe("bafy1");
    expect(cidFromUrl("ipfs://bafy2")).toBe("bafy2");
    expect(cidFromUrl("https://g/a.mp3")).toBeNull();
  });
});

describe("fetchIpfs", () => {
  const url = "https://gateway.pinata.cloud/ipfs/bafyF";

  it("moves to the next gateway on an error status or a network failure", async () => {
    const seen: string[] = [];
    const answers: (() => Response)[] = [
      () => new Response("", { status: 429 }),
      () => {
        throw new TypeError("network");
      },
      () => new Response("ok"),
    ];
    const fetchImpl = (async (u: string | URL | Request) => {
      seen.push(String(u));
      return answers.shift()!();
    }) as typeof fetch;
    vi.stubEnv("NEXT_PUBLIC_IPFS_GATEWAY", "https://primary.example");
    // three candidates: primary, ipfs.io, dweb.link
    const res = await fetchIpfs(url, {}, { fetchImpl });
    expect(await res.text()).toBe("ok");
    expect(seen).toEqual([
      "https://primary.example/ipfs/bafyF",
      "https://ipfs.io/ipfs/bafyF",
      "https://dweb.link/ipfs/bafyF",
    ]);
  });

  it("gives up a stalled gateway after the timeout", async () => {
    let calls = 0;
    const fetchImpl = ((_u: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      if (calls === 1)
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
        );
      return Promise.resolve(new Response("second"));
    }) as typeof fetch;
    const res = await fetchIpfs(url, {}, { fetchImpl, timeoutMs: 20 });
    expect(await res.text()).toBe("second");
  });

  it("throws when every gateway fails, and stops at once when the caller aborts", async () => {
    const failing = (async () => new Response("", { status: 504 })) as typeof fetch;
    await expect(fetchIpfs(url, {}, { fetchImpl: failing })).rejects.toThrow(/504/);

    const ctrl = new AbortController();
    let calls = 0;
    const aborting = (async () => {
      calls += 1;
      ctrl.abort();
      throw new DOMException("aborted", "AbortError");
    }) as typeof fetch;
    await expect(fetchIpfs(url, { signal: ctrl.signal }, { fetchImpl: aborting })).rejects.toThrow(/aborted/);
    expect(calls).toBe(1);
  });
});

describe("attachGatewayFallback", () => {
  class FakeAudio extends EventTarget {
    src = "";
    loads = 0;
    plays = 0;
    load() {
      this.loads += 1;
    }
    play() {
      this.plays += 1;
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    }
  }

  it("starts on the first gateway and moves on errors, resuming playback", () => {
    const audio = new FakeAudio();
    const off = attachGatewayFallback(audio as unknown as HTMLMediaElement, "ipfs://bafyAud");
    expect(audio.src).toBe("https://gateway.pinata.cloud/ipfs/bafyAud");
    void audio.play();
    audio.dispatchEvent(new Event("error"));
    expect(audio.src).toBe("https://ipfs.io/ipfs/bafyAud");
    expect(audio.plays).toBe(2);
    audio.dispatchEvent(new Event("error"));
    audio.dispatchEvent(new Event("error")); // no more gateways: stays on the last
    expect(audio.src).toBe("https://dweb.link/ipfs/bafyAud");
    off();
  });
});
