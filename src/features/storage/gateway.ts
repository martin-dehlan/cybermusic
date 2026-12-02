/**
 * Playback gateways (#27). Stored URLs name the gateway they were uploaded through, but
 * playback resolves the CID against the configured gateway first and public fallbacks
 * after it, so switching gateway needs no data migration and one gateway being down
 * does not stop playback. Shared by browser and server; no Node APIs.
 */

const DEFAULT_GATEWAY = "https://gateway.pinata.cloud";
/** Public IPFS gateways with CORS, tried in order when the primary fails. */
const FALLBACK_GATEWAYS = ["https://ipfs.io", "https://dweb.link"];
/** The dev/e2e Pinata mock serves files nobody else has: never rewrite or fall back. */
const MOCK_PATH = "/api/storage/mock/ipfs/";

const trimSlash = (s: string) => s.replace(/\/+$/, "");

/** Primary first, then fallbacks, without duplicates. */
export function playbackGateways(primary = process.env.NEXT_PUBLIC_IPFS_GATEWAY || DEFAULT_GATEWAY): string[] {
  return [...new Set([trimSlash(primary), ...FALLBACK_GATEWAYS])];
}

/** The CID inside an IPFS gateway URL or ipfs:// URI, or null. */
export function cidFromUrl(url: string): string | null {
  const m = /^ipfs:\/\/([^/?#]+)/.exec(url) ?? /\/ipfs\/([^/?#]+)/.exec(url);
  return m ? m[1] : null;
}

/** `cid` plus any path after it (`bafy.../meta.json`), as stored in the URL. */
function cidPath(url: string): string | null {
  const m = /^ipfs:\/\/([^?#]+)/.exec(url) ?? /\/ipfs\/([^?#]+)/.exec(url);
  return m ? m[1] : null;
}

/** Every URL to try for this file, best first. Non-IPFS and mock URLs come back as is. */
export function playbackUrls(url: string, gateways = playbackGateways()): string[] {
  if (url.includes(MOCK_PATH)) return [url];
  const path = cidPath(url);
  if (!path) return [url];
  return gateways.map((g) => `${g}/ipfs/${path}`);
}

/** The URL to start playback with. */
export function playbackUrl(url: string): string {
  return playbackUrls(url)[0];
}

/**
 * fetch() an IPFS file, moving to the next gateway on a network error, a non-2xx answer
 * or no answer within `timeoutMs`. The caller's signal also cancels the body download.
 * Throws the last error when every gateway fails.
 */
export async function fetchIpfs(
  url: string,
  init: RequestInit = {},
  { timeoutMs = 15_000, fetchImpl = fetch }: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<Response> {
  const outer = init.signal ?? undefined;
  outer?.throwIfAborted();
  let lastError: unknown = new Error("No gateway to try");
  for (const candidate of playbackUrls(url)) {
    const stall = new AbortController();
    const timer = setTimeout(() => stall.abort(new DOMException("Gateway timed out", "TimeoutError")), timeoutMs);
    const signal = outer ? AbortSignal.any([outer, stall.signal]) : stall.signal;
    try {
      const res = await fetchImpl(candidate, { ...init, signal });
      if (res.ok) return res;
      void res.body?.cancel().catch(() => {});
      lastError = new Error(`Gateway answered ${res.status}`);
    } catch (err) {
      if (outer?.aborted) throw err; // the caller cancelled: do not try the next gateway
      lastError = err;
    } finally {
      clearTimeout(timer); // the stall timer covers the wait for headers only
    }
  }
  throw lastError;
}

/** How long an <audio> element may take to load metadata before the next gateway is tried. */
export const MEDIA_STALL_MS = 15_000;

/**
 * Point an <audio> element at the first gateway and move to the next one when it fails
 * or stalls. Playback resumes on the next gateway only if the element was playing (a
 * paused preview stays paused). `onExhausted` runs when the last gateway fails too.
 * Returns a cleanup function.
 */
export function attachGatewayFallback(
  audio: HTMLMediaElement,
  url: string,
  { onExhausted, stallMs = MEDIA_STALL_MS }: { onExhausted?: () => void; stallMs?: number } = {}
): () => void {
  const urls = playbackUrls(url);
  let i = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(advance, stallMs);
  };
  const loaded = () => clearTimeout(timer);
  let done = false;
  function advance() {
    clearTimeout(timer);
    if (done) return;
    if (i + 1 >= urls.length) {
      done = true; // the stall timer and a late "error" must not report twice
      onExhausted?.();
      return;
    }
    const resume = !audio.paused;
    i += 1;
    audio.src = urls[i];
    audio.load();
    arm();
    if (resume) void audio.play().catch(() => {});
  }
  audio.addEventListener("error", advance);
  audio.addEventListener("loadedmetadata", loaded);
  audio.src = urls[0];
  arm();
  return () => {
    done = true;
    clearTimeout(timer);
    audio.removeEventListener("error", advance);
    audio.removeEventListener("loadedmetadata", loaded);
  };
}

/** The part of a WaveSurfer instance the fallback needs. */
export interface LoadsUrls {
  on(event: "error" | "destroy", cb: () => void): unknown;
  load(url: string): Promise<unknown>;
}

/**
 * WaveSurfer: when the first gateway fails, try the next ones in turn. WaveSurfer 7 can
 * emit "error" more than once for one failed load, so only the first event starts the
 * fallback; after that each failure is seen through the rejected load() promise.
 */
export function attachWaveSurferFallback(ws: LoadsUrls, url: string): void {
  const urls = playbackUrls(url);
  let started = false;
  let destroyed = false;
  ws.on("destroy", () => (destroyed = true)); // DAW re-render or unmount: stop trying
  ws.on("error", () => {
    if (started || urls.length < 2) return;
    started = true;
    void (async () => {
      for (const next of urls.slice(1)) {
        if (destroyed) return;
        try {
          await ws.load(next);
          return;
        } catch {
          // next gateway
        }
      }
    })();
  });
}
