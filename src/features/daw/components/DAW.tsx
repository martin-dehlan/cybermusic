"use client";

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TrackUploadRefused, useApi } from "@/features/songs/hooks/useApi";
import { RightsDialog, type PendingAudio } from "@/features/songs/components/RightsDialog";
import { LICENCE_VERSION } from "@/lib/licence";
import { StorageFull, useIpfs } from "@/features/storage/hooks/useIpfs";
import { AudioRejected } from "@/features/storage/audio/prepare-audio";
import { useRecorder } from "@/features/daw/hooks/useRecorder";
import { useMetronome } from "@/features/daw/hooks/useMetronome";
import { useAudioEngine, useEngineState } from "@/features/daw/hooks/useAudioEngine";
import { useArrangement } from "@/features/daw/hooks/useArrangement";
import { useToast } from "@/components/ui/Toast";
import type { LoopRegion } from "../engine/AudioEngine";
import { clipEnd, type Clip } from "../engine/clips";
import { gridSeconds, splitClip, type SnapMode } from "../engine/arrangement";
import { secondsPerBar, secondsPerBeat } from "../engine/timing";
import { TrackEffects, DEFAULT_EFFECTS, type EffectValues } from "./TrackEffects";
import { TransportBar } from "./TransportBar";
import { TimelineRuler } from "./TimelineRuler";
import { TimelineToolbar } from "./TimelineToolbar";
import { TrackRow } from "./TrackRow";
import { ClipLane } from "./ClipLane";
import { TRACK_HEIGHT } from "./colors";
import type { Track } from "@/types";
import { IPFS_DELETE_NOTE } from "@/features/storage/schemas";

interface TrackState {
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
}

interface DAWProps {
  tracks: Track[];
  songId: number;
  duration: number;
  bpm: number;
  isOwner: boolean;
  /** Whether the signed-in user may upload or record into this track. */
  canAddAudio: (track: Track) => boolean;
  /** Whether the track has a report button. */
  canReport: (track: Track) => boolean;
  onTrackUpdated: (track: Track) => void;
  onTrackDeleted: (trackId: number) => void;
  onReportTrack: (track: Track) => void;
}

const MIN_PX_PER_SECOND = 2;
const MAX_PX_PER_SECOND = 1000;
const ZOOM_STEP = 1.5;

const clampZoom = (pps: number) => Math.min(MAX_PX_PER_SECOND, Math.max(MIN_PX_PER_SECOND, pps));

export function DAW({
  tracks,
  songId,
  duration,
  bpm,
  isOwner,
  canAddAudio,
  canReport,
  onTrackUpdated,
  onTrackDeleted,
  onReportTrack,
}: DAWProps) {
  const [trackStates, setTrackStates] = useState<Map<number, TrackState>>(new Map());
  const [currentTime, setCurrentTime] = useState(0);
  const [dragOverTrackId, setDragOverTrackId] = useState<number | null>(null);
  const [uploadingTrackIds, setUploadingTrackIds] = useState<ReadonlySet<number>>(new Set());
  const setUploading = useCallback((trackId: number, on: boolean) => {
    setUploadingTrackIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(trackId);
      else next.delete(trackId);
      return next;
    });
  }, []);
  /** Chosen, dropped or recorded audio that waits for the rights confirmation; the first is asked now. */
  const [pendingAudio, setPendingAudio] = useState<PendingAudio[]>([]);
  const nextPendingId = useRef(0);
  const [trackOrder, setTrackOrder] = useState<number[]>([]);
  const [dragSourceId, setDragSourceId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const [recordingTrackId, setRecordingTrackId] = useState<number | null>(null);
  const [fxOpenTrackId, setFxOpenTrackId] = useState<number | null>(null);
  const [trackEffects, setTrackEffects] = useState<Map<number, EffectValues>>(new Map());
  const [looping, setLooping] = useState(false);
  const [loopRegion, setLoopRegion] = useState<LoopRegion | null>(null);
  const [masterVolume, setMasterVolume] = useState(0.8);
  const [snapMode, setSnapMode] = useState<SnapMode>("beat");
  /** Zoom chosen by the user; null = fit the song to the view. */
  const [userPxPerSecond, setUserPxPerSecond] = useState<number | null>(null);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [selected, setSelected] = useState<{ trackKey: string; clipId: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const animFrameRef = useRef<number>(0);
  const wasPlayingRef = useRef(false);
  const hasCountedPlayRef = useRef(false);
  const lastStateUpdateRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  /** Keeps the time under the cursor in place across a zoom. */
  const zoomAnchorRef = useRef<{ seconds: number; x: number } | null>(null);

  const { uploadTrack, deleteTrack } = useApi();
  const { uploading, uploadFile } = useIpfs();
  const { recording, recordingTime, startRecording, stopRecording, cancelRecording } = useRecorder();
  const { stopMetronome } = useMetronome();
  const { toast } = useToast();

  const { engine, failed: engineFailed } = useAudioEngine();
  const engineState = useEngineState(engine);
  const playing = engineState.status === "playing";
  const timelineDuration = engineState.duration || duration;

  const onLoadError = useCallback(() => toast("Could not load a track's audio", "error"), [toast]);
  const { clips, setTrackClips, newClipId, sourcesVersion, failed, retry } = useArrangement(
    engine,
    tracks,
    onLoadError
  );

  // ------------------------------------------------------------------ geometry
  const tempo = engineState.bpm;
  const sig = engineState.timeSignature;
  const bar = secondsPerBar(tempo, sig);
  const grid = gridSeconds(snapMode, tempo, sig);
  const fitPxPerSecond = viewportWidth > 0 ? clampZoom(viewportWidth / Math.max(4, timelineDuration * 1.05)) : 50;
  const pxPerSecond = userPxPerSecond ?? fitPxPerSecond;
  const contentSeconds = Math.max(timelineDuration, duration) + bar * 4;
  const contentWidth = Math.max(viewportWidth, Math.ceil(contentSeconds * pxPerSecond));

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewportWidth(el.clientWidth);
    measure();
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    zoomAnchorRef.current = null;
    el.scrollLeft = Math.max(0, anchor.seconds * pxPerSecond - anchor.x);
    setScrollLeft(el.scrollLeft);
  }, [pxPerSecond]);

  const zoomTo = useCallback(
    (next: number, anchorX?: number) => {
      const el = scrollRef.current;
      const x = anchorX ?? (el ? el.clientWidth / 2 : 0);
      const left = el?.scrollLeft ?? 0;
      const clamped = clampZoom(next);
      if (clamped === pxPerSecond) return; // at a zoom limit: nothing to anchor
      zoomAnchorRef.current = { seconds: (left + x) / pxPerSecond, x };
      setUserPxPerSecond(clamped);
    },
    [pxPerSecond]
  );

  // Ctrl/Cmd + wheel zooms around the cursor (needs a non-passive listener).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomTo(pxPerSecond * Math.exp(-e.deltaY * 0.002), e.clientX - rect.left);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [pxPerSecond, zoomTo]);

  // ------------------------------------------------------------------ tracks
  const trackIds = tracks.map((t) => t.id).join(",");
  useEffect(() => {
    setTrackOrder((prev) => {
      const ids = trackIds.split(",").filter(Boolean).map(Number);
      const currentIds = new Set(ids);
      const kept = prev.filter((id) => currentIds.has(id));
      const newIds = ids.filter((id) => !kept.includes(id));
      const next = [...kept, ...newIds];
      if (next.length === prev.length && next.every((id, i) => id === prev[i])) return prev;
      return next;
    });
  }, [trackIds]);

  const orderedTracks =
    trackOrder.length > 0
      ? (trackOrder.map((id) => tracks.find((t) => t.id === id)).filter(Boolean) as Track[])
      : tracks;

  const handleDragEnd = useCallback(() => {
    if (dragSourceId !== null && dragOverId !== null && dragSourceId !== dragOverId) {
      setTrackOrder((prev) => {
        const next = [...prev];
        const fromIdx = next.indexOf(dragSourceId);
        const toIdx = next.indexOf(dragOverId);
        if (fromIdx === -1 || toIdx === -1) return prev;
        next.splice(fromIdx, 1);
        next.splice(toIdx, 0, dragSourceId);
        return next;
      });
    }
    setDragSourceId(null);
    setDragOverId(null);
  }, [dragSourceId, dragOverId]);

  useEffect(() => {
    setTrackStates((prev) => {
      const next = new Map<number, TrackState>();
      trackIds
        .split(",")
        .filter(Boolean)
        .map(Number)
        .forEach((id) => {
          next.set(id, prev.get(id) ?? { volume: 0.8, pan: 0, muted: false, solo: false });
        });
      return next;
    });
  }, [trackIds]);

  useEffect(() => {
    if (engineFailed) toast("Audio engine failed to load. Reload the page to try again.", "error");
  }, [engineFailed, toast]);

  // Channel strips follow trackStates; strips of tracks that went away are removed.
  const mixedTracksRef = useRef<{ engine: typeof engine; ids: Set<string> }>({
    engine: null,
    ids: new Set(),
  });
  useEffect(() => {
    if (!engine) return;
    if (mixedTracksRef.current.engine !== engine) {
      mixedTracksRef.current = { engine, ids: new Set() };
    }
    const ids = new Set([...trackStates.keys()].map(String));
    mixedTracksRef.current.ids.forEach((id) => {
      if (!ids.has(id)) engine.removeTrack(id);
    });
    mixedTracksRef.current.ids = ids;
    trackStates.forEach((ts, id) => engine.setTrackMix(String(id), ts));
  }, [engine, trackStates]);

  useEffect(() => {
    engine?.setMasterVolume(masterVolume);
  }, [engine, masterVolume]);

  useEffect(() => {
    engine?.setTempo(bpm);
  }, [engine, bpm]);

  useEffect(() => {
    if (!engine) return;
    const region = loopRegion ?? (timelineDuration > 0 ? { start: 0, end: timelineDuration } : null);
    engine.setLoop(looping ? region : null);
  }, [engine, looping, loopRegion, timelineDuration]);

  // ------------------------------------------------------------------ playhead
  const placePlayhead = useCallback(
    (t: number) => {
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${t * pxPerSecond}px)`;
    },
    [pxPerSecond]
  );

  const showPosition = useCallback(
    (t: number) => {
      currentTimeRef.current = t;
      setCurrentTime(t);
      placePlayhead(t);
    },
    [placePlayhead]
  );

  useLayoutEffect(() => placePlayhead(currentTimeRef.current), [placePlayhead]);

  const tickPlayback = useCallback(() => {
    if (!engine) return;
    const t = engine.getPosition();
    currentTimeRef.current = t;
    placePlayhead(t);

    // Follow the playhead when it leaves the view.
    const el = scrollRef.current;
    if (el) {
      const x = t * pxPerSecond;
      if (x > el.scrollLeft + el.clientWidth * 0.95 || x < el.scrollLeft) {
        el.scrollLeft = Math.max(0, x - el.clientWidth * 0.1);
      }
    }

    const now = performance.now();
    if (now - lastStateUpdateRef.current > 100) {
      lastStateUpdateRef.current = now;
      setCurrentTime(t);
    }
    animFrameRef.current = requestAnimationFrame(tickPlayback);
  }, [engine, pxPerSecond, placePlayhead]);

  useEffect(() => {
    if (playing) {
      animFrameRef.current = requestAnimationFrame(tickPlayback);
    } else {
      cancelAnimationFrame(animFrameRef.current);
      // Settle the display where the engine stopped (pause, end of song).
      if (engine) showPosition(engine.getPosition());
    }
    return () => cancelAnimationFrame(animFrameRef.current);
    // showPosition is intentionally not a dependency: only play state changes settle it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, tickPlayback, engine]);

  // ------------------------------------------------------------------ transport
  const playAll = useCallback(async () => {
    if (!engine) return;
    try {
      await engine.play();
    } catch {
      toast("Audio could not start", "error");
      return;
    }
    if (!hasCountedPlayRef.current) {
      hasCountedPlayRef.current = true;
      fetch(`/api/songs/${songId}/play`, { method: "POST" }).catch(() => {});
    }
  }, [engine, songId, toast]);

  const pauseAll = useCallback(() => {
    engine?.pause();
  }, [engine]);

  const stopAll = useCallback(() => {
    engine?.stop();
    showPosition(0);
    stopMetronome();
  }, [engine, stopMetronome, showPosition]);

  const seekTo = useCallback(
    (seconds: number) => {
      const target = Math.max(0, Math.min(contentSeconds, seconds));
      engine?.seek(target);
      showPosition(target);
    },
    [engine, contentSeconds, showPosition]
  );

  const secondsAtPointer = useCallback(
    (clientX: number) => {
      const rect = contentRef.current?.getBoundingClientRect();
      return rect ? Math.max(0, (clientX - rect.left) / pxPerSecond) : 0;
    },
    [pxPerSecond]
  );

  // Scroll position drives canvas redraws: update it at most once per frame.
  const scrollFrameRef = useRef(0);
  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (scrollFrameRef.current) return;
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = 0;
      setScrollLeft(el.scrollLeft);
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(scrollFrameRef.current), []);

  /** Ends an in-progress scrub (pointer listeners on document). */
  const endScrubRef = useRef<(() => void) | null>(null);
  useEffect(() => () => endScrubRef.current?.(), []);

  /** Click or drag on the ruler or empty lane space scrubs the playhead. */
  const handleSeekPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      setSelected(null);
      wasPlayingRef.current = playing;
      if (playing) engine?.pause();
      seekTo(secondsAtPointer(e.clientX));

      endScrubRef.current?.();
      const onMove = (ev: PointerEvent) => seekTo(secondsAtPointer(ev.clientX));
      const detach = () => {
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        document.removeEventListener("pointercancel", onUp);
        endScrubRef.current = null;
      };
      const onUp = () => {
        detach();
        if (wasPlayingRef.current) void engine?.play();
      };
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onUp);
      document.addEventListener("pointercancel", onUp);
      endScrubRef.current = detach;
    },
    [playing, engine, seekTo, secondsAtPointer]
  );

  // ------------------------------------------------------------------ clip edits
  const editable = isOwner;
  const playheadTime = currentTime;

  const splitTargets = useMemo(() => {
    const at = playheadTime;
    const inside = (c: Clip) => c.start < at && at < clipEnd(c);
    if (selected) {
      const clip = clips.get(selected.trackKey)?.find((c) => c.id === selected.clipId);
      if (clip && inside(clip)) return [{ trackKey: selected.trackKey, clip }];
    }
    const all: { trackKey: string; clip: Clip }[] = [];
    clips.forEach((list, trackKey) => list.forEach((clip) => inside(clip) && all.push({ trackKey, clip })));
    return all;
  }, [clips, selected, playheadTime]);

  const handleSplit = useCallback(() => {
    const at = currentTimeRef.current;
    const byTrack = new Map<string, Clip[]>();
    for (const { trackKey, clip } of splitTargets) {
      const list = byTrack.get(trackKey) ?? clips.get(trackKey) ?? [];
      const parts = splitClip(clip, at, newClipId(trackKey));
      if (!parts) continue;
      byTrack.set(trackKey, list.flatMap((c) => (c.id === clip.id ? parts : [c])));
    }
    byTrack.forEach((list, trackKey) => setTrackClips(trackKey, list));
  }, [splitTargets, clips, newClipId, setTrackClips]);

  const handleDeleteClip = useCallback(() => {
    if (!selected) return;
    const list = clips.get(selected.trackKey) ?? [];
    setTrackClips(
      selected.trackKey,
      list.filter((c) => c.id !== selected.clipId)
    );
    setSelected(null);
  }, [selected, clips, setTrackClips]);

  // ------------------------------------------------------------------ keyboard
  const uploadedCount = tracks.filter((t) => t.ipfsUrl).length;

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      // An open dialog owns the keyboard: Space there presses its buttons.
      if (document.querySelector("dialog[open]")) return;

      switch (e.code) {
        case "Space":
          e.preventDefault();
          if (uploadedCount === 0) return;
          if (playing) pauseAll();
          else void playAll();
          break;
        case "Home":
          e.preventDefault();
          stopAll();
          break;
        case "ArrowLeft":
          e.preventDefault();
          seekTo(currentTimeRef.current - 5);
          break;
        case "ArrowRight":
          e.preventDefault();
          seekTo(currentTimeRef.current + 5);
          break;
        case "KeyL":
          e.preventDefault();
          setLooping((l) => !l);
          break;
        case "KeyM":
          e.preventDefault();
          setMasterVolume((v) => (v > 0 ? 0 : 0.8));
          break;
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [playing, seekTo, uploadedCount, playAll, pauseAll, stopAll]);

  // ------------------------------------------------------------------ track actions
  const updateTrackState = useCallback((trackId: number, update: Partial<TrackState>) => {
    setTrackStates((prev) => {
      const next = new Map(prev);
      const existing = next.get(trackId);
      if (existing) next.set(trackId, { ...existing, ...update });
      return next;
    });
  }, []);

  // The track was deleted during its take: its stop button is gone, so stop the microphone here.
  useEffect(() => {
    if (recording && recordingTrackId !== null && !tracks.some((t) => t.id === recordingTrackId)) cancelRecording();
  }, [recording, recordingTrackId, tracks, cancelRecording]);

  const askRights = useCallback(
    (trackId: number, file: File, isTake: boolean, error?: string) => {
      const instrument = tracks.find((t) => t.id === trackId)?.instrument ?? "Track";
      const id = nextPendingId.current++;
      setPendingAudio((prev) => [...prev, { id, trackId, instrument, file, isTake, error }]);
    },
    [tracks]
  );

  const handleRecord = useCallback(
    async (trackId: number) => {
      if (recording && recordingTrackId === trackId) {
        // A file arrived during the take: end the take, keep the file.
        if (tracks.find((t) => t.id === trackId)?.ipfsUrl) {
          cancelRecording();
          setRecordingTrackId(null);
          toast("This track already has audio", "error");
          return;
        }
        try {
          const { blob } = await stopRecording();
          setRecordingTrackId(null);
          askRights(trackId, new File([blob], "recording.webm", { type: "audio/webm" }), true);
        } catch {
          toast("Recording failed", "error");
        }
      } else {
        if (recording) cancelRecording();
        try {
          if (!(await startRecording())) return;
          setRecordingTrackId(trackId);
          toast("Recording started — click again to stop", "info");
        } catch {
          toast("Microphone access denied", "error");
        }
      }
    },
    [recording, recordingTrackId, tracks, stopRecording, startRecording, cancelRecording, askRights, toast]
  );

  // By id: a late close must not drop the next one in line.
  const closeRights = useCallback((id?: number) => setPendingAudio((prev) => prev.filter((a) => a.id !== id)), []);

  /** The rights are confirmed (M6.2): only now does the audio leave the browser. */
  const handleRightsConfirmed = useCallback(async () => {
    const audio = pendingAudio[0];
    if (!audio) return;
    const { trackId, file, isTake } = audio;
    closeRights(audio.id);
    // A take is the only copy: it goes back into the dialog, to retry or to save.
    const fail = (reason: string) => {
      if (isTake) askRights(trackId, file, true, reason);
      else toast(reason, "error");
    };
    // Another file may have arrived, or be on its way, while the dialog was open: keep that one (#102).
    if (tracks.find((t) => t.id === trackId)?.ipfsUrl) return fail("This track already has audio.");
    if (uploadingTrackIds.has(trackId)) return fail("Another file is still uploading to this track.");

    setUploading(trackId, true);
    try {
      const { url } = await uploadFile(file);
      const updated = await uploadTrack(trackId, url, LICENCE_VERSION);
      onTrackUpdated(updated);
      toast(isTake ? "Recording uploaded" : "Track uploaded successfully", "success");
    } catch (err) {
      const known =
        err instanceof AudioRejected || err instanceof StorageFull || err instanceof TrackUploadRefused;
      fail(known ? err.message : isTake ? "The upload failed. Try again." : "Failed to upload track");
    } finally {
      setUploading(trackId, false);
    }
  }, [pendingAudio, tracks, uploadingTrackIds, closeRights, askRights, setUploading, uploadFile, uploadTrack, onTrackUpdated, toast]);

  const handleDelete = useCallback(
    async (trackId: number) => {
      if (!confirm(`Delete this track?\n\n${IPFS_DELETE_NOTE}`)) return;
      try {
        await deleteTrack(trackId);
        onTrackDeleted(trackId);
        toast("Track deleted", "info");
      } catch {
        toast("Failed to delete track", "error");
      }
    },
    [deleteTrack, onTrackDeleted, toast]
  );

  const anySolo = Array.from(trackStates.values()).some((ts) => ts.solo);
  const beatPx = secondsPerBeat(tempo, sig) * pxPerSecond;
  const barPx = bar * pxPerSecond;
  const shownLoop = loopRegion ?? (looping && timelineDuration > 0 ? { start: 0, end: timelineDuration } : null);

  return (
    <div className="bg-[#0c0c0e] rounded-xl overflow-hidden border border-zinc-800/50 shadow-2xl select-none">
      <RightsDialog
        audio={pendingAudio[0] ?? null}
        onConfirm={handleRightsConfirmed}
        onCancel={() => closeRights(pendingAudio[0]?.id)}
      />

      <TransportBar
        playing={playing}
        canPlay={uploadedCount > 0 && engine !== null}
        currentTime={currentTime}
        timelineDuration={timelineDuration}
        bpm={bpm}
        timeSignature={sig}
        looping={looping}
        masterVolume={masterVolume}
        uploading={uploading}
        recording={recording}
        onPlay={playAll}
        onPause={pauseAll}
        onStop={stopAll}
        onToggleLoop={() => setLooping((l) => !l)}
        onMasterVolumeChange={setMasterVolume}
      />

      <TimelineToolbar
        snapMode={snapMode}
        onSnapModeChange={setSnapMode}
        onZoomIn={() => zoomTo(pxPerSecond * ZOOM_STEP)}
        onZoomOut={() => zoomTo(pxPerSecond / ZOOM_STEP)}
        onZoomFit={() => setUserPxPerSecond(null)}
        editable={editable}
        canSplit={splitTargets.length > 0}
        canDelete={selected !== null}
        onSplit={handleSplit}
        onDeleteClip={handleDeleteClip}
      />

      <div
        ref={scrollRef}
        className="relative overflow-x-auto overflow-y-hidden"
        onScroll={handleScroll}
      >
        <div ref={contentRef} className="relative" style={{ width: contentWidth }}>
          <TimelineRuler
            pxPerSecond={pxPerSecond}
            scrollLeft={scrollLeft}
            viewportWidth={viewportWidth}
            contentWidth={contentWidth}
            bpm={tempo}
            timeSignature={sig}
            loop={shownLoop}
            looping={looping}
            grid={grid}
            onSeekPointerDown={handleSeekPointerDown}
            onLoopChange={(region) => {
              setLoopRegion(region);
              setLooping(true);
            }}
          />

          {orderedTracks.map((track, idx) => {
            const ts = trackStates.get(track.id);
            const trackKey = String(track.id);
            const trackClips = clips.get(trackKey);
            const isDimmed = (ts?.muted ?? false) || (anySolo && !ts?.solo);
            return (
              <TrackRow
                key={track.id}
                track={track}
                index={idx}
                volume={ts?.volume ?? 0.8}
                muted={ts?.muted ?? false}
                solo={ts?.solo ?? false}
                isOwner={isOwner}
                canAddAudio={canAddAudio(track)}
                canReport={canReport(track)}
                isDimmed={isDimmed}
                isDragOver={dragOverTrackId === track.id}
                isUploading={uploadingTrackIds.has(track.id)}
                isRecording={recording && recordingTrackId === track.id}
                recordingTime={recordingTime}
                beatPx={beatPx}
                barPx={barPx}
                contentWidth={contentWidth}
                viewportWidth={viewportWidth}
                onVolumeChange={(v) => updateTrackState(track.id, { volume: v })}
                onToggleMute={() => updateTrackState(track.id, { muted: !(ts?.muted ?? false) })}
                onToggleSolo={() => updateTrackState(track.id, { solo: !(ts?.solo ?? false) })}
                onUpload={(file) => askRights(track.id, file, false)}
                onRecord={() => handleRecord(track.id)}
                onDelete={() => handleDelete(track.id)}
                onReport={() => onReportTrack(track)}
                onDragStart={() => setDragSourceId(track.id)}
                onDragOver={() => setDragOverId(track.id)}
                onDragEnd={handleDragEnd}
                onDropFile={(file) => {
                  setDragOverTrackId(null);
                  askRights(track.id, file, false);
                }}
                onDragFileOver={() => setDragOverTrackId(track.id)}
                onDragFileLeave={() => setDragOverTrackId(null)}
              >
                {track.ipfsUrl &&
                  (failed.has(trackKey) ? (
                    <div className="absolute inset-0">
                      <div className="sticky left-0 flex w-fit items-center gap-2 pl-44 pt-12 text-xs text-red-400">
                        Couldn&apos;t load this track&apos;s audio.
                        <button
                          className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-200 hover:bg-zinc-700"
                          onClick={retry}
                        >
                          Retry
                        </button>
                      </div>
                    </div>
                  ) : trackClips ? (
                    <ClipLane
                      clips={trackClips}
                      engine={engine}
                      sourcesVersion={sourcesVersion}
                      instrument={track.instrument}
                      pxPerSecond={pxPerSecond}
                      scrollLeft={scrollLeft}
                      viewportWidth={viewportWidth}
                      grid={grid}
                      editable={editable}
                      selectedClipId={selected?.trackKey === trackKey ? selected.clipId : null}
                      onSelect={(clipId) => setSelected(clipId ? { trackKey, clipId } : null)}
                      onCommit={(next) => setTrackClips(trackKey, next)}
                      onBackgroundPointerDown={handleSeekPointerDown}
                    />
                  ) : (
                    <div
                      className="absolute inset-0 cursor-crosshair"
                      onPointerDown={handleSeekPointerDown}
                    >
                      <div className="sticky left-0 w-fit pl-44 pt-12 text-xs text-zinc-500">
                        Loading audio…
                      </div>
                    </div>
                  ))}
              </TrackRow>
            );
          })}

          <div
            ref={playheadRef}
            className="absolute top-0 bottom-0 left-0 z-30 pointer-events-none will-change-transform"
          >
            <div
              className="absolute top-0 -translate-x-1/2 w-0 h-0"
              style={{
                borderLeft: "6px solid transparent",
                borderRight: "6px solid transparent",
                borderTop: "8px solid #34d399",
              }}
            />
            <div className="absolute top-[8px] bottom-0 -translate-x-1/2 w-px bg-emerald-400/80" />
          </div>

          {tracks.length === 0 && (
            <div className="sticky left-0 flex items-center justify-center" style={{ width: viewportWidth, height: TRACK_HEIGHT * 2 }}>
              <div className="text-center text-zinc-600">
                <svg
                  className="w-12 h-12 mx-auto mb-3 opacity-20"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1}
                >
                  <path d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z" />
                </svg>
                <p className="text-sm">{isOwner ? "Add a track to start your session" : "No tracks yet"}</p>
                <p className="text-xs text-zinc-700 mt-1">Space = play · Arrows = seek · L = loop</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {fxOpenTrackId !== null &&
        (() => {
          const track = tracks.find((t) => t.id === fxOpenTrackId);
          if (!track) return null;
          return (
            <div className="border-t border-zinc-800/40 p-3 bg-[#0e0e10]">
              <TrackEffects
                instrument={track.instrument}
                values={trackEffects.get(fxOpenTrackId) ?? DEFAULT_EFFECTS}
                onChange={(vals) => {
                  setTrackEffects((prev) => {
                    const next = new Map(prev);
                    next.set(fxOpenTrackId, vals);
                    return next;
                  });
                }}
                onClose={() => setFxOpenTrackId(null)}
              />
            </div>
          );
        })()}

      <style jsx>{`
        @keyframes indeterminate {
          0% {
            transform: translateX(-100%);
          }
          100% {
            transform: translateX(350%);
          }
        }
      `}</style>
    </div>
  );
}
