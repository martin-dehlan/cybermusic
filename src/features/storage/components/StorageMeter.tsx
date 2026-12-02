"use client";

import { useStorageUsage } from "../hooks/useStorageUsage";

const fmt = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/** How much of the user's upload quota is used. Shown on the user's own profile. */
export function StorageMeter() {
  const { usage, error } = useStorageUsage();

  if (error) return <p className="text-xs text-zinc-500">Storage usage unavailable</p>;
  if (!usage) return <div className="h-9 w-56 animate-pulse rounded bg-zinc-800/60" aria-hidden />;

  const held = usage.usedBytes + usage.reservedBytes;
  const ratio = Math.min(1, held / usage.quotaBytes);
  const pct = Math.round(ratio * 100);
  const bar = ratio >= 0.95 ? "bg-red-500" : ratio >= 0.8 ? "bg-amber-400" : "bg-emerald-500";

  return (
    <div className="w-56">
      <div className="mb-1 flex justify-between text-xs text-zinc-400">
        <span>Storage</span>
        <span className="tabular-nums">
          {fmt(held)} of {fmt(usage.quotaBytes)}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-zinc-800"
        role="meter"
        aria-label="Storage used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${fmt(held)} of ${fmt(usage.quotaBytes)} used`}
      >
        <div className={`h-full ${bar} transition-[width] motion-reduce:transition-none`} style={{ width: `${pct}%` }} />
      </div>
      {ratio >= 0.95 && <p className="mt-1 text-xs text-red-400">Almost full. Delete tracks to make room.</p>}
    </div>
  );
}
