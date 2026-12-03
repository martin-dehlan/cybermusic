"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import type { ProfileUpdate, PublicProfile } from "../schemas";

export type ProfileState =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "error" }
  | { kind: "ready"; profile: PublicProfile };

/** Load a public profile. `reloadKey` refetches it (e.g. after the linked wallet changed). */
export function useProfile(id: string | null, reloadKey?: unknown) {
  const [state, setState] = useState<ProfileState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id) return;
    let live = true;
    fetch(`/api/users/${encodeURIComponent(id)}`)
      .then(async (r) => {
        if (!live) return;
        if (r.status === 404) return setState({ kind: "missing" });
        if (!r.ok) return setState({ kind: "error" });
        setState({ kind: "ready", profile: (await r.json()) as PublicProfile });
      })
      .catch(() => live && setState({ kind: "error" }));
    return () => {
      live = false;
    };
  }, [id, reloadKey, attempt]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  /** Show a saved profile without a refetch. */
  const replace = useCallback((profile: PublicProfile) => setState({ kind: "ready", profile }), []);

  return { state, retry, replace };
}

function failureText(status: number): string {
  if (status === 400) return "Remove invisible or special characters (such as tabs or direction marks), then save again.";
  if (status === 401) return "Your session ended. Sign in again, then save.";
  if (status === 429) return "Too many changes at once. Wait a minute, then save again.";
  return "Your profile could not be saved. Please try again.";
}

/**
 * Save the signed-in user's own profile, then refresh the session so the navbar shows the new
 * name (update({}) POSTs and the jwt callback re-reads the name; see src/lib/auth/index.ts).
 */
export function useSaveProfile() {
  const { update } = useSession();
  return useCallback(
    async (patch: ProfileUpdate) => {
      const result = await saveProfile(patch);
      // In the background: the saved profile shows at once; the navbar follows when it lands.
      if (result.ok) void update({}).catch(() => {});
      return result;
    },
    [update]
  );
}

async function saveProfile(update: ProfileUpdate): Promise<{ ok: true; profile: PublicProfile } | { ok: false; message: string }> {
  try {
    const res = await fetch("/api/users/me", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(update),
    });
    if (!res.ok) return { ok: false, message: failureText(res.status) };
    return { ok: true, profile: (await res.json()) as PublicProfile };
  } catch {
    return { ok: false, message: failureText(0) };
  }
}
