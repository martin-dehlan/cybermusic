"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { SongList } from "@/features/songs/components/SongList";
import { StorageMeter } from "@/features/storage/components/StorageMeter";
import { WalletLink } from "@/features/web3/lazy";
import { Skeleton } from "@/components/ui/Skeleton";
import { Avatar } from "@/features/profile/components/Avatar";
import { EditProfile } from "@/features/profile/components/EditProfile";
import { useProfile } from "@/features/profile/hooks/useProfile";
import { AccountData } from "@/features/account/components/AccountData";
import type { PublicProfile } from "@/features/profile/schemas";
import type { Song } from "@/types";

const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black";

// One static page for every profile (next.config.ts rewrites /profile/<id> here), so profiles
// are never server-rendered per request (#2, guardrail 1). The id comes from the URL in the
// browser; plain /profile shows your own.
function idFromPath(pathname: string | null): string | null {
  const m = pathname?.match(/^\/profile\/([^/]+)\/?$/);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1]; // malformed escape (e.g. %E0): look it up as is, which shows "not found"
  }
}

const displayNameOf = (p: PublicProfile) =>
  p.name ?? (p.address ? `${p.address.slice(0, 6)}…${p.address.slice(-4)}` : "Anonymous");

export default function ProfilePage() {
  const { userId } = useAuth();
  const pathId = idFromPath(usePathname());
  const profileId = pathId ?? userId;
  // key: moving from one profile to another starts fresh (no stale profile, edit form closed).
  return <ProfileView key={profileId ?? ""} pathId={pathId} profileId={profileId} />;
}

function ProfileView({ pathId, profileId }: { pathId: string | null; profileId: string | null }) {
  const { userId, address: ownAddress, isLoading: authLoading } = useAuth();
  const isOwnProfile = !!userId && userId === profileId;
  const [editing, setEditing] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const focusEditButton = useRef(false);
  // After save or cancel the form is gone: give focus back to the Edit profile button.
  useEffect(() => {
    if (!editing && focusEditButton.current) {
      focusEditButton.current = false;
      editButton.current?.focus();
    }
  }, [editing]);
  const closeEditor = useCallback(() => {
    focusEditButton.current = true;
    setEditing(false);
  }, []);

  // Own profile: reload when the linked wallet changes (Wallet section below). Wait for the
  // session first, or own profiles would load twice.
  const { state, retry, replace } = useProfile(authLoading ? null : profileId, isOwnProfile ? ownAddress ?? "" : null);

  if (!pathId && !authLoading && !userId) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
        <h1 className="text-xl font-bold">Your profile</h1>
        <p className="text-sm text-zinc-400">Sign in to see and edit your profile.</p>
        <Link href="/login" className={`inline-block px-4 py-2 bg-white text-black rounded-lg text-sm font-medium ${FOCUS}`}>
          Sign in
        </Link>
      </div>
    );
  }

  if (state.kind === "loading" || !profileId) return <ProfileSkeleton />;
  if (state.kind === "missing") {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
        <h1 className="text-xl font-bold">Profile not found</h1>
        <p className="text-sm text-zinc-400">This profile doesn&apos;t exist, or the account was deleted.</p>
        <Link href="/discover" className={`inline-block text-sm underline underline-offset-4 ${FOCUS}`}>Discover songs</Link>
      </div>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="max-w-xl mx-auto px-4 py-16 text-center space-y-3">
        <p className="text-sm text-zinc-400">The profile could not be loaded.</p>
        <button type="button" onClick={retry} className={`px-4 py-2 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`}>
          Try again
        </button>
      </div>
    );
  }

  const profile = state.profile;
  const displayName = displayNameOf(profile);

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="flex flex-wrap items-start gap-4 mb-8">
        <Avatar avatar={profile.avatar} displayName={displayName} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold break-words">{displayName}</h1>
          {profile.address && (
            <p className="text-sm text-zinc-400 font-mono" title={profile.address}>
              {profile.address.slice(0, 6)}…{profile.address.slice(-4)}
            </p>
          )}
          {profile.bio && <p className="mt-2 text-sm whitespace-pre-line break-words">{profile.bio}</p>}
          <p className="text-xs text-zinc-400 mt-2">
            Joined {new Date(profile.createdAt * 1000).toLocaleDateString()}
          </p>
        </div>
        {isOwnProfile && !editing && (
          <div className="flex flex-col items-end gap-3">
            <button
              ref={editButton}
              type="button"
              onClick={() => setEditing(true)}
              className={`px-3 py-1.5 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`}
            >
              Edit profile
            </button>
            <StorageMeter />
          </div>
        )}
      </div>

      {isOwnProfile && editing && (
        <section aria-labelledby="edit-heading" className="mb-8 p-4 rounded-xl border border-zinc-800">
          <h2 id="edit-heading" className="text-sm font-semibold mb-4">Edit profile</h2>
          <EditProfile
            profile={profile}
            onSaved={(p) => {
              replace(p);
              closeEditor();
            }}
            onCancel={closeEditor}
          />
        </section>
      )}

      {isOwnProfile && (
        <section aria-labelledby="wallet-heading" className="mb-8 p-4 rounded-xl border border-zinc-800">
          <h2 id="wallet-heading" className="text-sm font-semibold">Wallet</h2>
          <p className="text-xs text-zinc-400 mt-1 mb-3">
            Optional. You only need a wallet to mint a song as an NFT.
          </p>
          <WalletLink />
        </section>
      )}

      <ProfileSongs profileId={profile.id} />

      {isOwnProfile && (
        <section aria-labelledby="account-heading" className="mt-12 p-4 rounded-xl border border-zinc-800">
          <h2 id="account-heading" className="text-sm font-semibold mb-3">Your data</h2>
          <AccountData />
        </section>
      )}
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <div className="max-w-4xl mx-auto px-4 py-8" aria-busy="true" aria-label="Loading profile">
      <div className="flex items-start gap-4 mb-8">
        <Skeleton className="size-16 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <Skeleton className="h-9 w-64 mb-6" />
      <Skeleton className="h-32" />
    </div>
  );
}

type ListState = { kind: "loading" } | { kind: "error" } | { kind: "ready"; songs: Song[] };

function useSongList(url: string, attempt: number): ListState {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    fetch(url)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        const songs = (await r.json()) as Song[];
        if (live) setState({ kind: "ready", songs });
      })
      .catch(() => live && setState({ kind: "error" }));
    return () => {
      live = false;
    };
  }, [url, attempt]);
  return state;
}

/** The user's songs and contributions. */
function ProfileSongs({ profileId }: { profileId: string }) {
  const [attempt, setAttempt] = useState(0);
  const songs = useSongList(`/api/songs?creator=${encodeURIComponent(profileId)}`, attempt);
  const contributions = useSongList(`/api/users/${encodeURIComponent(profileId)}/contributions`, attempt);
  const [tab, setTab] = useState<"songs" | "contributions">("songs");

  const tabClass = (on: boolean) =>
    `px-4 py-2 rounded-lg text-sm font-medium transition ${FOCUS} ${on ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"}`;
  const count = (s: ListState) => (s.kind === "ready" ? ` (${s.songs.length})` : "");
  const shown = tab === "songs" ? songs : contributions;

  return (
    <>
      <div className="flex gap-2 mb-6">
        <button type="button" onClick={() => setTab("songs")} aria-pressed={tab === "songs"} className={tabClass(tab === "songs")}>
          Songs{count(songs)}
        </button>
        <button type="button" onClick={() => setTab("contributions")} aria-pressed={tab === "contributions"} className={tabClass(tab === "contributions")}>
          Contributions{count(contributions)}
        </button>
      </div>
      {shown.kind === "loading" && <Skeleton className="h-32" />}
      {shown.kind === "error" && (
        <div className="text-center py-12 space-y-3">
          <p className="text-sm text-zinc-400">This list could not be loaded.</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className={`px-4 py-2 border border-zinc-700 rounded-lg text-sm hover:bg-zinc-800 transition ${FOCUS}`}>
            Try again
          </button>
        </div>
      )}
      {shown.kind === "ready" &&
        (shown.songs.length > 0 ? (
          <SongList songs={shown.songs} />
        ) : (
          <p className="text-zinc-400 text-center py-12">{tab === "songs" ? "No songs yet" : "No contributions yet"}</p>
        ))}
    </>
  );
}
