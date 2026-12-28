"use client";

import { useCallback, useEffect, useState } from "react";
import type { CloseNoticeInput, ModerateInput, ModerateResult, ModerationList, ModerationListName } from "../schemas";

export type ListState<T> =
  | { kind: "loading" }
  | { kind: "signedOut" }
  /** Not an admin (any more). */
  | { kind: "denied" }
  | { kind: "error" }
  | { kind: "ready"; items: T[]; more: boolean; loadingMore: boolean };

const failed = (status: number) =>
  status === 401 ? ({ kind: "signedOut" } as const) : status === 403 ? ({ kind: "denied" } as const) : ({ kind: "error" } as const);

async function load<T>(list: ModerationListName, before?: number): Promise<ModerationList<T> | number> {
  try {
    const res = await fetch(`/api/admin/moderation?list=${list}${before ? `&before=${before}` : ""}`);
    return res.ok ? ((await res.json()) as ModerationList<T>) : res.status;
  } catch {
    return 0;
  }
}

/**
 * One list of the admin page. `onAccess` (a stable function) hears whether the API takes this
 * user for an admin, after every answer that says so.
 */
export function useModerationList<T>(list: ModerationListName, onAccess: (access: "signedOut" | "denied" | "ok") => void) {
  const [state, setState] = useState<ListState<T>>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void load<T>(list).then((r) => {
      if (!live) return;
      const next = typeof r === "number" ? failed(r) : ({ kind: "ready", ...r, loadingMore: false } as const);
      setState(next);
      if (next.kind !== "error") onAccess(next.kind === "ready" ? "ok" : next.kind);
    });
    return () => {
      live = false;
    };
  }, [list, attempt, onAccess]);

  /** Reads the list again; what is on screen stays until the answer is there. */
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  /** Adds the page after the entry `before`. False when they could not be loaded. */
  const loadMore = useCallback(
    async (before: number) => {
      const busy = (loadingMore: boolean) => setState((s) => (s.kind === "ready" ? { ...s, loadingMore } : s));
      busy(true);
      const r = await load<T>(list, before);
      if (typeof r === "number") {
        busy(false);
        return false;
      }
      setState((s) => (s.kind === "ready" ? { kind: "ready", items: [...s.items, ...r.items], more: r.more, loadingMore: false } : s));
      return true;
    },
    [list]
  );

  return { state, reload, retry, loadMore };
}

/** Close a notice; the HTTP status, 0 when there was no answer. */
export async function sendNoticeClosed(input: CloseNoticeInput): Promise<number> {
  try {
    const res = await fetch("/api/admin/notices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return res.status;
  } catch {
    return 0;
  }
}

/** Send one decision. */
export async function sendDecision(input: ModerateInput): Promise<ModerateResult | { status: number }> {
  try {
    const res = await fetch("/api/admin/moderation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    return res.ok ? ((await res.json()) as ModerateResult) : { status: res.status };
  } catch {
    return { status: 0 };
  }
}
