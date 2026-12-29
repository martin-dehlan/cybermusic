"use client";

import { useCallback, useEffect, useState } from "react";
import type { Impressum } from "../types";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; impressum: Impressum };

async function load(): Promise<State> {
  try {
    const res = await fetch("/api/impressum", { signal: AbortSignal.timeout(10_000) });
    return res.ok ? { kind: "ready", impressum: (await res.json()) as Impressum } : { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

/** Who runs the site, from the server's environment (M6.6). */
export function useImpressum() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void load().then((s) => {
      if (live) setState(s);
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { state, retry };
}
