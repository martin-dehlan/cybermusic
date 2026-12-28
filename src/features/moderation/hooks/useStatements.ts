"use client";

import { useCallback, useEffect, useState } from "react";
import type { ModerationList, StatementItem } from "../schemas";

type State = { kind: "loading" } | { kind: "signedOut" } | { kind: "error" } | ({ kind: "ready" } & ModerationList<StatementItem>);

async function load(): Promise<State> {
  try {
    const res = await fetch("/api/statements");
    if (res.ok) return { kind: "ready", ...((await res.json()) as ModerationList<StatementItem>) };
    return { kind: res.status === 401 ? "signedOut" : "error" };
  } catch {
    return { kind: "error" };
  }
}

/** The signed-in user's statements of reasons (M6.5). */
export function useStatements() {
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
