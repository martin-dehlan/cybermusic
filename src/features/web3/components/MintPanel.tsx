"use client";

import type { Song, Track } from "@/types";
import { CreateNFT } from "./CreateNFT";
import { WalletProviders } from "./WalletProviders";

export default function MintPanel({ song, tracks }: { song: Song; tracks: Track[] }) {
  return (
    <WalletProviders>
      <CreateNFT song={song} tracks={tracks} />
    </WalletProviders>
  );
}
