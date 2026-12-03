"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { SongList } from "@/features/songs/components/SongList";
import { StorageMeter } from "@/features/storage/components/StorageMeter";
import { WalletLink } from "@/features/web3/lazy";
import type { Song } from "@/types";

interface UserProfile {
  id: string;
  name: string | null;
  address: string | null;
  authProvider: string;
  createdAt: number;
}

export default function ProfilePage() {
  const params = useParams();
  const profileId = params.id as string;
  const { userId, address: ownAddress, isLoading: authLoading } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [contributions, setContributions] = useState<Song[]>([]);
  const [tab, setTab] = useState<"songs" | "contributions">("songs");

  const isOwnProfile = userId === profileId;

  // Own profile: refetch when the linked wallet changes (link/unlink below).
  const linkedKey = isOwnProfile ? (ownAddress ?? "") : null;
  useEffect(() => {
    if (authLoading) return; // wait, or own profiles would load twice (null → address)
    fetch(`/api/users/${profileId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setProfile)
      .catch(() => {});
  }, [profileId, linkedKey, authLoading]);

  useEffect(() => {
    // Fetch songs created by this user
    fetch(`/api/songs?creator=${profileId}`)
      .then((r) => r.json())
      .then(setSongs)
      .catch(() => {});

    // Fetch songs where user contributed tracks
    fetch(`/api/users/${profileId}/contributions`)
      .then((r) => r.json())
      .then(setContributions)
      .catch(() => {});
  }, [profileId]);

  if (!profile) {
    return (
      <div className="flex items-center justify-center flex-1 text-zinc-500">
        Loading profile...
      </div>
    );
  }

  const displayName =
    profile.name ??
    (profile.address
      ? `${profile.address.slice(0, 6)}...${profile.address.slice(-4)}`
      : "Anonymous");

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      {/* Profile Header */}
      <div className="flex flex-wrap items-center gap-4 mb-8">
        <div className="w-16 h-16 rounded-full bg-gradient-to-br from-emerald-500 to-blue-600 flex items-center justify-center text-2xl font-bold">
          {displayName.charAt(0).toUpperCase()}
        </div>
        <div>
          <h1 className="text-2xl font-bold">{displayName}</h1>
          <p className="text-sm text-zinc-500">
            {songs.length} songs · {contributions.length} contributions
            {profile.address && (
              <span className="ml-2 text-zinc-600">
                {profile.address.slice(0, 6)}...{profile.address.slice(-4)}
              </span>
            )}
          </p>
          <p className="text-xs text-zinc-600 mt-0.5">
            Joined {new Date(profile.createdAt * 1000).toLocaleDateString()}
          </p>
        </div>
        {isOwnProfile && (
          <div className="sm:ml-auto">
            <StorageMeter />
          </div>
        )}
      </div>

      {isOwnProfile && (
        <section aria-labelledby="wallet-heading" className="mb-8 p-4 rounded-xl border border-zinc-800">
          <h2 id="wallet-heading" className="text-sm font-semibold">Wallet</h2>
          <p className="text-xs text-zinc-500 mt-1 mb-3">
            Optional. You only need a wallet to mint a song as an NFT.
          </p>
          <WalletLink />
        </section>
      )}

      {/* Tabs */}
      <div className="flex gap-2 mb-6">
        <button
          onClick={() => setTab("songs")}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
            tab === "songs" ? "bg-zinc-800 text-white" : "text-zinc-500 hover:text-white"
          }`}
        >
          Songs ({songs.length})
        </button>
        <button
          onClick={() => setTab("contributions")}
          className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
            tab === "contributions" ? "bg-zinc-800 text-white" : "text-zinc-500 hover:text-white"
          }`}
        >
          Contributions ({contributions.length})
        </button>
      </div>

      {/* Content */}
      {tab === "songs" && (
        songs.length > 0 ? (
          <SongList songs={songs} />
        ) : (
          <p className="text-zinc-500 text-center py-12">No songs yet</p>
        )
      )}
      {tab === "contributions" && (
        contributions.length > 0 ? (
          <SongList songs={contributions} />
        ) : (
          <p className="text-zinc-500 text-center py-12">No contributions yet</p>
        )
      )}
    </div>
  );
}
