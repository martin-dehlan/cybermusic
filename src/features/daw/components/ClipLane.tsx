"use client";

import { useEffect, useRef, useState } from "react";
import type { AudioEngine } from "../engine/AudioEngine";
import { clipEnd, type Clip } from "../engine/clips";
import { moveClip, snap, sortClips, trimClipEnd, trimClipStart } from "../engine/arrangement";
import { peakRange } from "../engine/peaks";
import { getTrackColor, TRACK_HEIGHT } from "./colors";

type DragKind = "move" | "trim-start" | "trim-end";

interface DragState {
  kind: DragKind;
  clipId: string;
  pointerX: number;
  original: Clip;
  preview: Clip;
  moved: boolean;
}

interface ClipLaneProps {
  clips: Clip[];
  engine: AudioEngine | null;
  /** Changes when a source finishes loading (waveforms redraw). */
  sourcesVersion: number;
  instrument: string;
  pxPerSecond: number;
  scrollLeft: number;
  viewportWidth: number;
  /** Snap grid in seconds, 0 = off. */
  grid: number;
  editable: boolean;
  selectedClipId: string | null;
  onSelect: (clipId: string | null) => void;
  onCommit: (clips: Clip[]) => void;
  /** Pointer down on empty lane space: seek there. */
  onBackgroundPointerDown: (e: React.PointerEvent) => void;
}

const HANDLE_PX = 6;
const HEADER_PX = 14;

/**
 * One track's lane: a viewport-sized canvas that draws the waveforms of visible clips,
 * plus a box per clip for selecting, moving and trimming.
 */
export function ClipLane({
  clips,
  engine,
  sourcesVersion,
  instrument,
  pxPerSecond,
  scrollLeft,
  viewportWidth,
  grid,
  editable,
  selectedClipId,
  onSelect,
  onCommit,
  onBackgroundPointerDown,
}: ClipLaneProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const color = (alpha: number) => getTrackColor(instrument, alpha);
  const [drag, setDrag] = useState<DragState | null>(null);

  const shown = drag
    ? clips.map((c) => (c.id === drag.clipId ? drag.preview : c))
    : clips;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || viewportWidth <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const height = TRACK_HEIGHT;
    canvas.width = Math.round(viewportWidth * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewportWidth, height);

    const top = HEADER_PX;
    const mid = top + (height - top) / 2;
    const amp = (height - top) / 2 - 2;
    const viewStart = scrollLeft / pxPerSecond;
    const viewEnd = (scrollLeft + viewportWidth) / pxPerSecond;
    const secondsPerPx = 1 / pxPerSecond;
    ctx.fillStyle = getTrackColor(instrument, 0.85);

    for (const clip of shown) {
      if (clipEnd(clip) < viewStart || clip.start > viewEnd) continue;
      const peaks = engine?.getPeaks(clip.sourceId);
      if (!peaks) continue;
      const x0 = Math.max(0, Math.floor(clip.start * pxPerSecond - scrollLeft));
      const x1 = Math.min(viewportWidth, Math.ceil(clipEnd(clip) * pxPerSecond - scrollLeft));
      for (let x = x0; x < x1; x++) {
        const t = (x + scrollLeft) / pxPerSecond - clip.start + clip.offset;
        const [min, max] = peakRange(peaks, t, t + secondsPerPx);
        const y0 = mid - max * amp;
        const h = Math.max(1, (max - min) * amp);
        ctx.fillRect(x, y0, 1, h);
      }
    }
  }, [shown, engine, sourcesVersion, instrument, pxPerSecond, scrollLeft, viewportWidth]);

  const startDrag = (e: React.PointerEvent, clip: Clip, kind: DragKind) => {
    e.stopPropagation();
    onSelect(clip.id);
    if (!editable || e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ kind, clipId: clip.id, pointerX: e.clientX, original: clip, preview: clip, moved: false });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const dt = (e.clientX - drag.pointerX) / pxPerSecond;
    const o = drag.original;
    let preview: Clip;
    if (drag.kind === "move") preview = moveClip(o, snap(o.start + dt, grid));
    else if (drag.kind === "trim-start") preview = trimClipStart(o, snap(o.start + dt, grid));
    else {
      const sourceLength = engine?.getSourceDuration(o.sourceId) || o.offset + o.duration;
      preview = trimClipEnd(o, snap(clipEnd(o) + dt, grid), sourceLength);
    }
    setDrag({ ...drag, preview, moved: drag.moved || Math.abs(e.clientX - drag.pointerX) > 2 });
  };

  const onPointerUp = () => {
    if (!drag) return;
    if (drag.moved) {
      onCommit(sortClips(clips.map((c) => (c.id === drag.clipId ? drag.preview : c))));
    }
    setDrag(null);
  };

  return (
    <div className="absolute inset-0" onPointerDown={onBackgroundPointerDown}>
      <canvas
        ref={canvasRef}
        className="sticky left-0 top-0 block pointer-events-none"
        style={{ width: viewportWidth, height: TRACK_HEIGHT }}
      />
      {shown.map((clip) => {
        const selected = clip.id === selectedClipId;
        return (
          <div
            key={clip.id}
            data-clip-id={clip.id}
            className={`absolute top-0 bottom-0 rounded-sm ${editable ? "cursor-grab active:cursor-grabbing" : "cursor-default"}`}
            style={{
              left: clip.start * pxPerSecond,
              width: Math.max(2, clip.duration * pxPerSecond),
              background: color(selected ? 0.18 : 0.1),
              boxShadow: `inset 0 0 0 1px ${color(selected ? 0.95 : 0.45)}`,
            }}
            onPointerDown={(e) => startDrag(e, clip, "move")}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => setDrag(null)}
          >
            <div
              className="h-[14px] w-full rounded-t-sm"
              style={{ background: color(selected ? 0.6 : 0.3) }}
            />
            {editable && (
              <>
                <div
                  className="absolute left-0 top-0 bottom-0 cursor-ew-resize"
                  style={{ width: HANDLE_PX }}
                  title="Trim start"
                  onPointerDown={(e) => startDrag(e, clip, "trim-start")}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                />
                <div
                  className="absolute right-0 top-0 bottom-0 cursor-ew-resize"
                  style={{ width: HANDLE_PX }}
                  title="Trim end"
                  onPointerDown={(e) => startDrag(e, clip, "trim-end")}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
