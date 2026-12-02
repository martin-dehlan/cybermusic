"use client";

import { useEffect, useRef, useState } from "react";
import type { LoopRegion } from "../engine/AudioEngine";
import { snap } from "../engine/arrangement";
import { secondsPerBar, secondsPerBeat, type TimeSignature } from "../engine/timing";

interface TimelineRulerProps {
  pxPerSecond: number;
  scrollLeft: number;
  viewportWidth: number;
  contentWidth: number;
  bpm: number;
  timeSignature: TimeSignature;
  loop: LoopRegion | null;
  looping: boolean;
  grid: number;
  onSeekPointerDown: (e: React.PointerEvent) => void;
  onLoopChange: (region: LoopRegion) => void;
}

export const RULER_HEIGHT = 32;
const LOOP_STRIP_HEIGHT = 12;

/** Bar/beat ruler with a loop strip on top: drag in the strip to set the loop region. */
export function TimelineRuler({
  pxPerSecond,
  scrollLeft,
  viewportWidth,
  contentWidth,
  bpm,
  timeSignature,
  loop,
  looping,
  grid,
  onSeekPointerDown,
  onLoopChange,
}: TimelineRulerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [loopDrag, setLoopDrag] = useState<{ anchor: number; region: LoopRegion } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || viewportWidth <= 0) return;
    const height = RULER_HEIGHT - LOOP_STRIP_HEIGHT;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(viewportWidth * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewportWidth, height);

    const bar = secondsPerBar(bpm, timeSignature);
    const beat = secondsPerBeat(bpm, timeSignature);
    const barPx = bar * pxPerSecond;
    const beatPx = beat * pxPerSecond;
    // Label every n-th bar so labels stay >= 36px apart.
    const labelEvery = Math.max(1, 2 ** Math.ceil(Math.log2(Math.max(1, 36 / barPx))));
    const firstBar = Math.max(0, Math.floor(scrollLeft / barPx));
    const lastBar = Math.ceil((scrollLeft + viewportWidth) / barPx);

    ctx.font = "10px ui-monospace, monospace";
    for (let b = firstBar; b <= lastBar; b++) {
      const x = b * barPx - scrollLeft;
      const labelled = b % labelEvery === 0;
      ctx.strokeStyle = labelled ? "#52525b" : "#3f3f46";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, labelled ? 0 : height * 0.4);
      ctx.lineTo(Math.round(x) + 0.5, height);
      ctx.stroke();
      if (labelled) {
        ctx.fillStyle = "#a1a1aa";
        ctx.fillText(String(b + 1), x + 3, 10);
      }
      if (beatPx >= 10) {
        ctx.strokeStyle = "#27272a";
        for (let k = 1; k < timeSignature.numerator; k++) {
          const bx = Math.round(x + k * beatPx) + 0.5;
          ctx.beginPath();
          ctx.moveTo(bx, height * 0.7);
          ctx.lineTo(bx, height);
          ctx.stroke();
        }
      }
    }
  }, [pxPerSecond, scrollLeft, viewportWidth, bpm, timeSignature]);

  const secondsAt = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.max(0, (e.clientX - rect.left) / pxPerSecond);
  };

  const shownLoop = loopDrag?.region ?? loop;

  return (
    <div className="relative border-b border-zinc-800/40 bg-[#0e0e10]" style={{ width: contentWidth, height: RULER_HEIGHT }}>
      <div
        className="relative cursor-pointer bg-black/30"
        style={{ height: LOOP_STRIP_HEIGHT }}
        title="Drag to set the loop region"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          const anchor = snap(secondsAt(e), grid);
          setLoopDrag({ anchor, region: { start: anchor, end: anchor } });
        }}
        onPointerMove={(e) => {
          if (!loopDrag) return;
          const t = snap(secondsAt(e), grid);
          const start = Math.min(loopDrag.anchor, t);
          const end = Math.max(loopDrag.anchor, t);
          setLoopDrag({ ...loopDrag, region: { start, end } });
        }}
        onPointerUp={() => {
          if (loopDrag && loopDrag.region.end - loopDrag.region.start > 0.05) {
            onLoopChange(loopDrag.region);
          }
          setLoopDrag(null);
        }}
        onPointerCancel={() => setLoopDrag(null)}
      >
        {shownLoop && (
          <div
            className={`absolute top-0.5 bottom-0.5 rounded-sm ${
              looping || loopDrag ? "bg-blue-500/60" : "bg-zinc-600/40"
            }`}
            style={{
              left: shownLoop.start * pxPerSecond,
              width: Math.max(2, (shownLoop.end - shownLoop.start) * pxPerSecond),
            }}
          />
        )}
      </div>
      <div
        className="relative cursor-pointer"
        style={{ height: RULER_HEIGHT - LOOP_STRIP_HEIGHT }}
        onPointerDown={onSeekPointerDown}
      >
        <canvas
          ref={canvasRef}
          className="sticky left-0 top-0 block"
          style={{ width: viewportWidth, height: RULER_HEIGHT - LOOP_STRIP_HEIGHT }}
        />
      </div>
    </div>
  );
}
