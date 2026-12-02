"use client";

import { SNAP_MODES, type SnapMode } from "../engine/arrangement";

interface TimelineToolbarProps {
  snapMode: SnapMode;
  onSnapModeChange: (mode: SnapMode) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomFit: () => void;
  editable: boolean;
  canSplit: boolean;
  canDelete: boolean;
  onSplit: () => void;
  onDeleteClip: () => void;
}

const SNAP_LABELS: Record<SnapMode, string> = {
  off: "Off",
  bar: "Bar",
  beat: "Beat",
  "1/8": "1/8",
  "1/16": "1/16",
};

const button =
  "h-7 px-2.5 rounded-md text-xs font-medium bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white transition disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-zinc-800";

/** Snap, zoom and clip edit controls above the timeline. */
export function TimelineToolbar({
  snapMode,
  onSnapModeChange,
  onZoomIn,
  onZoomOut,
  onZoomFit,
  editable,
  canSplit,
  canDelete,
  onSplit,
  onDeleteClip,
}: TimelineToolbarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-2 bg-[#0e0e10] border-b border-zinc-800/50">
      <label className="flex items-center gap-1.5 text-xs text-zinc-400">
        Snap
        <select
          value={snapMode}
          onChange={(e) => onSnapModeChange(e.target.value as SnapMode)}
          className="h-7 rounded-md bg-zinc-800 px-2 text-xs text-zinc-200"
        >
          {SNAP_MODES.map((m) => (
            <option key={m} value={m}>
              {SNAP_LABELS[m]}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-1" role="group" aria-label="Zoom">
        <button className={button} onClick={onZoomOut} title="Zoom out (Ctrl/Cmd + wheel)" aria-label="Zoom out">
          −
        </button>
        <button className={button} onClick={onZoomFit} title="Fit song to view">
          Fit
        </button>
        <button className={button} onClick={onZoomIn} title="Zoom in (Ctrl/Cmd + wheel)" aria-label="Zoom in">
          +
        </button>
      </div>

      {editable && (
        <div className="flex items-center gap-1">
          <button className={button} onClick={onSplit} disabled={!canSplit} title="Split clips at the playhead">
            Split
          </button>
          <button className={button} onClick={onDeleteClip} disabled={!canDelete} title="Delete the selected clip">
            Delete clip
          </button>
        </div>
      )}
    </div>
  );
}
