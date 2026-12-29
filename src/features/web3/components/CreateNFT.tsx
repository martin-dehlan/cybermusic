"use client";

import { useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useAudioMixer } from "@/features/daw/hooks/useAudioMixer";
import { useIpfs } from "@/features/storage/hooks/useIpfs";
import { useContract } from "@/features/web3/hooks/useContract";
import { useApi } from "@/features/songs/hooks/useApi";
import type { Song, Track } from "@/types";

interface CreateNFTProps {
  song: Song;
  tracks: Track[];
  /** The saved song after each step, so the page around the panel shows its new status (#106). */
  onSongUpdated: (song: Song) => void;
}

export function CreateNFT({ song, tracks, onSongUpdated }: CreateNFTProps) {
  const { isConnected } = useAccount();
  const { mixing, progress, mixTracks } = useAudioMixer();
  const { uploading, uploadFile, uploadJson } = useIpfs();
  const { mint, wrongNetwork, switchNetwork, isSwitching, switchFailed, isPending, isConfirming, isSuccess, txHash } =
    useContract();
  const { fetchSong, updateSong } = useApi();

  // Resume where the song is: metadata written → mint step; minted → done (#104).
  const [step, setStep] = useState(song.status === "meta" || song.metaUrl ? 3 : 1);
  const [quantity, setQuantity] = useState(1);
  const [metadataUri, setMetadataUri] = useState<string | null>(song.metaUrl ?? null);
  // The mix from step 1: the song prop can lag behind the save, so the metadata must not read it.
  const [mixUrl, setMixUrl] = useState<string | null>(song.ipfsUrl ?? null);
  const [error, setError] = useState<string | null>(null);

  const uploadedTracks = tracks.filter((t) => t.ipfsUrl);

  // The transaction confirmed: record it, which freezes the song for good (#104). If this
  // write fails, the song stays "meta", which the server already treats as possibly minted.
  // The callback sits in a ref so that a new one from the page never sends the write again.
  const onSongUpdatedRef = useRef(onSongUpdated);
  useEffect(() => {
    onSongUpdatedRef.current = onSongUpdated;
  }, [onSongUpdated]);
  useEffect(() => {
    if (!isSuccess) return;
    updateSong(song.id, { status: "minted" })
      .then((saved) => onSongUpdatedRef.current(saved))
      .catch(() => {});
  }, [isSuccess, song.id, updateSong]);

  // Step 1: Mix all tracks into one audio file
  const handleMix = async () => {
    setError(null);
    try {
      // Fresh rows: a collaborator may have replaced a take since the page loaded.
      const fresh = await fetchSong(song.id);
      const trackUrls = (fresh.tracks ?? []).filter((t) => t.ipfsUrl).map((t) => t.ipfsUrl!);
      const blob = await mixTracks({ trackUrls, duration: song.duration });
      const { url } = await uploadFile(blob);
      onSongUpdated(await updateSong(song.id, { status: "uploaded", ipfs_url: url } as never));
      setMixUrl(url);
      setStep(2);
    } catch {
      setError("The mix could not be saved. Try again.");
    }
  };

  // Step 2: Create metadata JSON and upload to IPFS
  const handleMetadata = async () => {
    if (!mixUrl) return setStep(1);
    setError(null);
    try {
      // Fresh rows: the metadata must list the takes that are pinned now, not at page load.
      const fresh = await fetchSong(song.id);
      const takes = (fresh.tracks ?? []).filter((t) => t.ipfsUrl);
      const metadata = {
        name: fresh.name,
        description: `Collaborative song created on Cybermusic`,
        duration: fresh.duration,
        bpm: fresh.bpm,
        image: fresh.image,
        audio: mixUrl,
        external_url: "https://cybermusic.app",
        attributes: [
          { trait_type: "BPM", value: fresh.bpm },
          { trait_type: "Duration", value: fresh.duration },
          { trait_type: "Tracks", value: takes.length },
        ],
        tracks: takes.map((t) => ({
          instrument: t.instrument,
          audio: t.ipfsUrl,
        })),
      };
      const { url } = await uploadJson(metadata);
      onSongUpdated(await updateSong(song.id, { status: "meta", meta_url: url } as never));
      setMetadataUri(url);
      setStep(3);
    } catch {
      setError("The metadata could not be saved. Try again.");
    }
  };

  // Step 3: Mint NFT
  const handleMint = () => {
    if (!metadataUri) return;
    mint(metadataUri, quantity);
  };

  const success = (
    <div className="space-y-2">
      <p className="text-green-400 text-lg font-bold">
        Success! Your NFT was minted!
      </p>
      {txHash && (
        <a
          href={`https://sepolia.basescan.org/tx/${txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-blue-400 hover:underline"
        >
          View on Basescan
        </a>
      )}
    </div>
  );

  if (song.status === "minted") {
    return (
      <div className="mt-8 p-6 bg-zinc-900 border border-zinc-800 rounded-xl text-center text-zinc-400">
        {isSuccess ? success : "This song is minted as an NFT."}
      </div>
    );
  }

  if (uploadedTracks.length === 0) {
    return (
      <div className="mt-8 p-6 bg-zinc-900 border border-zinc-800 rounded-xl text-center text-zinc-500">
        Upload at least one track before minting
      </div>
    );
  }

  return (
    <div className="mt-8 p-6 bg-zinc-900 border border-zinc-800 rounded-xl">
      <h2 className="text-xl font-bold mb-6">Create NFT</h2>
      {error && (
        <p role="alert" className="mb-4 text-sm text-red-400">
          {error}
        </p>
      )}

      {/* Stepper indicator */}
      <div className="flex items-center gap-2 mb-8">
        {[1, 2, 3].map((s) => (
          <div key={s} className="flex items-center gap-2">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${
                step > s
                  ? "bg-green-600"
                  : step === s
                  ? "bg-white text-black"
                  : "bg-zinc-700 text-zinc-400"
              }`}
            >
              {step > s ? "✓" : s}
            </div>
            {s < 3 && (
              <div
                className={`w-16 h-0.5 ${
                  step > s ? "bg-green-600" : "bg-zinc-700"
                }`}
              />
            )}
          </div>
        ))}
      </div>

      {/* Step 1: Mix */}
      {step === 1 && (
        <div>
          <h3 className="text-lg font-semibold mb-2">Mix your Song</h3>
          <p className="text-zinc-400 text-sm mb-4">
            We will mix all {uploadedTracks.length} tracks and upload to IPFS.
            This plays in real-time — don&apos;t close the tab.
          </p>
          {mixing && (
            <div className="mb-4">
              <div className="h-2 bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-purple-500 transition-all"
                  style={{ width: `${progress * 100}%` }}
                />
              </div>
              <p className="text-xs text-zinc-500 mt-1">
                Mixing... {Math.round(progress * 100)}%
              </p>
            </div>
          )}
          <button
            onClick={handleMix}
            disabled={mixing || uploading}
            className="px-6 py-2.5 bg-pink-600 hover:bg-pink-500 disabled:bg-zinc-700 rounded-lg font-medium transition"
          >
            {mixing ? "Mixing..." : uploading ? "Uploading..." : "Mix Song"}
          </button>
        </div>
      )}

      {/* Step 2: Metadata */}
      {step === 2 && (
        <div>
          <h3 className="text-lg font-semibold mb-2">Create Metadata</h3>
          <p className="text-zinc-400 text-sm mb-4">
            This stores the song&apos;s NFT metadata on IPFS. After this step the song is locked: it
            can&apos;t be deleted and its mix and tracks can&apos;t change, because a token may point at them.
          </p>
          <button
            onClick={handleMetadata}
            disabled={uploading}
            className="px-6 py-2.5 bg-pink-600 hover:bg-pink-500 disabled:bg-zinc-700 rounded-lg font-medium transition"
          >
            {uploading ? "Uploading..." : "Create Metadata"}
          </button>
        </div>
      )}

      {/* Step 3: Mint */}
      {step === 3 && (
        <div>
          <h3 className="text-lg font-semibold mb-2">Mint NFT</h3>

          {!isConnected ? (
            <div className="space-y-4">
              <p className="text-zinc-400 text-sm">
                Your song is ready! Connect a wallet to mint it as an NFT.
              </p>
              <ConnectButton label="Connect Wallet to Mint" />
            </div>
          ) : isSuccess ? (
            success
          ) : wrongNetwork && !isPending && !isConfirming ? (
            // No mint button here: on another network it could cost real money (#140).
            <div className="space-y-4">
              <p className="text-zinc-400 text-sm">
                Your wallet is on another network. Minting only works on Base Sepolia, a test network.
              </p>
              {switchFailed && (
                <p role="alert" className="text-sm text-red-400">
                  The network was not switched. Try again, or choose Base Sepolia in your wallet.
                </p>
              )}
              <button
                onClick={switchNetwork}
                disabled={isSwitching}
                className="px-6 py-2.5 bg-pink-600 hover:bg-pink-500 disabled:bg-zinc-700 rounded-lg font-medium transition"
              >
                {isSwitching ? "Confirm in Wallet..." : "Switch to Base Sepolia"}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="text-sm text-zinc-400">
                  Quantity (1-5)
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="ml-3 w-16 px-3 py-1.5 bg-zinc-800 border border-zinc-700 rounded-lg text-center"
                />
              </div>
              <button
                onClick={handleMint}
                disabled={isPending || isConfirming}
                className="px-6 py-2.5 bg-pink-600 hover:bg-pink-500 disabled:bg-zinc-700 rounded-lg font-medium transition"
              >
                {isPending
                  ? "Confirm in Wallet..."
                  : isConfirming
                  ? "Confirming..."
                  : "Mint NFT"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
