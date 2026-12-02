import { describe, it, expect, vi, afterEach } from "vitest";
import {
  attachGatewayFallback,
  attachWaveSurferFallback,
  cidFromUrl,
  fetchIpfs,
  playbackGateways,
  playbackUrl,
  playbackUrls,
} from "./gateway";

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
    paused = true;
    loads = 0;
    plays = 0;
    load() {
      this.loads += 1;
    }
    play() {
      this.plays += 1;
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }
  const fake = () => new FakeAudio();
  const el = (a: FakeAudio) => a as unknown as HTMLMediaElement;

  it("starts on the first gateway and moves on errors, resuming playback", () => {
    const audio = fake();
    const onExhausted = vi.fn();
    const off = attachGatewayFallback(el(audio), "ipfs://bafyAud", { onExhausted });
    expect(audio.src).toBe("https://gateway.pinata.cloud/ipfs/bafyAud");
    void audio.play();
    audio.dispatchEvent(new Event("error"));
    expect(audio.src).toBe("https://ipfs.io/ipfs/bafyAud");
    expect(audio.plays).toBe(2);
    audio.dispatchEvent(new Event("error"));
    expect(onExhausted).not.toHaveBeenCalled();
    audio.dispatchEvent(new Event("error")); // no more gateways: stays on the last
    expect(audio.src).toBe("https://dweb.link/ipfs/bafyAud");
    expect(onExhausted).toHaveBeenCalledTimes(1);
    off();
  });

  it("reports exhaustion once, and nothing after cleanup", () => {
    vi.useFakeTimers();
    try {
      const audio = fake();
      const onExhausted = vi.fn();
      const off = attachGatewayFallback(el(audio), "ipfs://bafyE", { onExhausted, stallMs: 100 });
      vi.advanceTimersByTime(250); // stall, stall -> last gateway
      vi.advanceTimersByTime(100); // last gateway stalls: exhausted
      audio.dispatchEvent(new Event("error")); // a late error on the last gateway
      expect(onExhausted).toHaveBeenCalledTimes(1);

      const other = fake();
      const cb = vi.fn();
      const detach = attachGatewayFallback(el(other), "ipfs://bafyF", { onExhausted: cb, stallMs: 100 });
      detach();
      vi.advanceTimersByTime(1000);
      other.dispatchEvent(new Event("error"));
      expect(other.src).toBe("https://gateway.pinata.cloud/ipfs/bafyF");
      expect(cb).not.toHaveBeenCalled();
      off();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not start a preview the user paused while the gateway was failing", () => {
    const audio = fake();
    attachGatewayFallback(el(audio), "ipfs://bafyP");
    void audio.play();
    audio.pause(); // user moved on to another song
    audio.dispatchEvent(new Event("error"));
    expect(audio.src).toBe("https://ipfs.io/ipfs/bafyP");
    expect(audio.plays).toBe(1);
  });

  it("moves on when a gateway stalls, but not once metadata has loaded", () => {
    vi.useFakeTimers();
    try {
      const audio = fake();
      attachGatewayFallback(el(audio), "ipfs://bafyS", { stallMs: 1000 });
      vi.advanceTimersByTime(1001);
      expect(audio.src).toBe("https://ipfs.io/ipfs/bafyS");
      audio.dispatchEvent(new Event("loadedmetadata"));
      vi.advanceTimersByTime(5000);
      expect(audio.src).toBe("https://ipfs.io/ipfs/bafyS");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("attachWaveSurferFallback", () => {
  it("tries each fallback once, even when WaveSurfer emits error twice per failure", async () => {
    const handlers: (() => void)[] = [];
    const loads: string[] = [];
    const emit = () => handlers.forEach((h) => h());
    const ws = {
      on: (e: "error" | "destroy", cb: () => void) => (e === "error" ? handlers.push(cb) : 0),
      load: async (u: string) => {
        loads.push(u);
        if (u.includes("ipfs.io")) {
          emit(); // load() emits on failure...
          throw new Error("ipfs.io down"); // ...and rethrows
        }
      },
    };
    attachWaveSurferFallback(ws, "ipfs://bafyW");
    emit();
    emit(); // the constructor's catch emits the first failure again
    await new Promise((r) => setTimeout(r, 0));
    expect(loads).toEqual(["https://ipfs.io/ipfs/bafyW", "https://dweb.link/ipfs/bafyW"]);
  });

  it("stops trying once the waveform is destroyed", async () => {
    const on: Record<string, () => void> = {};
    const loads: string[] = [];
    const ws = {
      on: (e: "error" | "destroy", cb: () => void) => (on[e] = cb),
      load: async (u: string) => {
        loads.push(u);
        on.destroy(); // DAW re-rendered while the first fallback was loading
        throw new Error("aborted");
      },
    };
    attachWaveSurferFallback(ws, "ipfs://bafyD");
    on.error();
    await new Promise((r) => setTimeout(r, 0));
    expect(loads).toEqual(["https://ipfs.io/ipfs/bafyD"]);
  });
});

describe("fetchIpfs and the caller's signal", () => {
  it("does not start when already aborted, and passes the signal to the body", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const fetchImpl = vi.fn();
    await expect(fetchIpfs("ipfs://bafyX", { signal: ctrl.signal }, { fetchImpl: fetchImpl as never })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();

    const live = new AbortController();
    let seen: AbortSignal | undefined;
    const ok = (async (_u: string | URL | Request, init?: RequestInit) => {
      seen = init?.signal ?? undefined;
      return new Response("x");
    }) as typeof fetch;
    await fetchIpfs("ipfs://bafyX", { signal: live.signal }, { fetchImpl: ok });
    live.abort();
    expect(seen?.aborted).toBe(true); // a body still downloading would be cancelled
  });
});
