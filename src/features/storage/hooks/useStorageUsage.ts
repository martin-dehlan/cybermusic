"use client";

import { useCallback, useEffect, useState } from "react";
import type { StorageUsage } from "../schemas";

/** The signed-in user's storage usage; `refresh` after an upload or delete. */
export function useStorageUsage(enabled = true) {
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/uploads/usage", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setUsage((await res.json()) as StorageUsage);
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  return { usage, error, refresh };
}
