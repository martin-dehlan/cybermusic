"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../engine/AudioEngine";
import type { Clip } from "../engine/clips";
import type { Track } from "@/types";

/** Clips per track, keyed by String(track.id). */
export type ClipMap = ReadonlyMap<string, Clip[]>;

/**
 * Clip state of the arrangement and its sync to the engine.
 *
 * Each uploaded track starts as one clip spanning its file. Edits replace a track's clips
 * through `setTrackClips`. Edits are kept in memory for now; the versioned project format
 * with autosave (M2.6) persists them.
 */
export function useArrangement(
  engine: AudioEngine | null,
  tracks: Track[],
  onLoadError: () => void
) {
  const [clips, setClips] = useState<ClipMap>(new Map());
  /** Bumps whenever a source finishes loading, so waveforms redraw. */
  const [sourcesVersion, setSourcesVersion] = useState(0);
  /** Track keys whose audio failed to load. */
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const loadedRef = useRef<{ engine: AudioEngine | null; urls: Map<string, string> }>({
    engine: null,
    urls: new Map(),
  });
  const idCounter = useRef(0);
  /** Bumped by `retry` to load failed tracks again. */
  const [retryTick, setRetryTick] = useState(0);
  const retry = useCallback(() => setRetryTick((t) => t + 1), []);

  const newClipId = useCallback((trackKey: string) => {
    idCounter.current += 1;
    return `${trackKey}-${Date.now().toString(36)}-${idCounter.current}`;
  }, []);

  const setTrackClips = useCallback(
    (trackKey: string, next: Clip[]) => {
      setClips((prev) => {
        const map = new Map(prev);
        map.set(trackKey, next);
        return map;
      });
      engine?.setClips(trackKey, next);
    },
    [engine]
  );

  const tracksKey = tracks.map((t) => `${t.id}:${t.ipfsUrl ?? ""}`).join("|");
  useEffect(() => {
    if (!engine) return;
    if (loadedRef.current.engine !== engine) {
      loadedRef.current = { engine, urls: new Map() };
      setClips(new Map());
    }
    const known = loadedRef.current.urls;
    const wanted = new Map<string, string>();
    tracks.forEach((t) => {
      if (t.ipfsUrl) wanted.set(String(t.id), t.ipfsUrl);
    });

    /** Frees a decoded file once no track uses it any more. */
    const release = (url: string) => {
      if (![...known.values()].includes(url)) engine.releaseSource(url);
    };
    const setFailedFlag = (key: string, on: boolean) =>
      setFailed((prev) => {
        if (prev.has(key) === on) return prev;
        const next = new Set(prev);
        if (on) next.add(key);
        else next.delete(key);
        return next;
      });

    known.forEach((url, key) => {
      if (wanted.has(key)) return;
      known.delete(key);
      engine.removeTrack(key);
      release(url);
      setFailedFlag(key, false);
      setClips((prev) => {
        if (!prev.has(key)) return prev;
        const map = new Map(prev);
        map.delete(key);
        return map;
      });
    });

    wanted.forEach((url, key) => {
      const previous = known.get(key);
      if (previous === url) return;
      known.set(key, url);
      setFailedFlag(key, false);
      if (previous !== undefined) {
        // The track got a new file: its old clips go, and the old file is freed.
        engine.setClips(key, []);
        setClips((prev) => {
          const map = new Map(prev);
          map.delete(key);
          return map;
        });
        release(previous);
      }
      engine
        .loadSource(url, url)
        .then((length) => {
          // Skip if the track changed or went away while this file was loading.
          if (known.get(key) !== url || length <= 0) return;
          setSourcesVersion((v) => v + 1);
          // A new file on the track starts over as one clip spanning the file.
          setTrackClips(key, [
            { id: newClipId(key), sourceId: url, start: 0, offset: 0, duration: length },
          ]);
        })
        .catch(() => {
          if (known.get(key) !== url) return;
          known.delete(key);
          setFailedFlag(key, true);
          onLoadError();
        });
    });
    // `tracks` is represented by tracksKey; onLoadError is a stable callback by contract.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, tracksKey, setTrackClips, newClipId, retryTick]);

  return { clips, setTrackClips, newClipId, sourcesVersion, failed, retry };
}
