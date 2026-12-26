"use client";

import { createPortal } from "react-dom";
import { useSyncExternalStore } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import type { Song, Track } from "@/types";
import { slotStore, type Slot } from "../slots";
import { WalletProviders } from "./WalletProviders";
import { WalletSignInInner } from "./WalletSignIn";
import { LinkWalletInner } from "./LinkWallet";
import { CreateNFT } from "./CreateNFT";

function SlotContent({ slot }: { slot: Slot }) {
  switch (slot.kind) {
    case "button":
      return <ConnectButton {...(slot.props as React.ComponentProps<typeof ConnectButton>)} />;
    case "sign-in":
      return <WalletSignInInner />;
    case "link-wallet":
      return <LinkWalletInner />;
    case "mint": {
      const props = slot.props as { song: Song; tracks: Track[]; onSongUpdated: (song: Song) => void };
      return <CreateNFT {...props} />;
    }
  }
}

/** The one wallet provider tree for the page; renders every registered slot into its placeholder. */
export default function WalletRoot() {
  const slots = useSyncExternalStore(slotStore.subscribe, slotStore.getSnapshot, slotStore.getServerSnapshot);
  return (
    <WalletProviders>
      {slots.map((slot) => createPortal(<SlotContent slot={slot} />, slot.el, slot.id))}
    </WalletProviders>
  );
}
