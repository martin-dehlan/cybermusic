"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useId, useRef, useSyncExternalStore } from "react";
import type { ConnectButton } from "@rainbow-me/rainbowkit";
import type { Song, Track } from "@/types";
import { slotStore, type SlotKind } from "./slots";

// The only entry points to wallet UI outside src/features/web3 (eslint-enforced). Each export
// renders an empty placeholder (also on the server); the one WalletRoot fills it in the browser.
// `import type` above is erased, so no wallet code reaches the server bundle.

const WalletRoot = dynamic(() => import("./components/WalletRoot"), { ssr: false });

/** Mount once, in the root providers: loads the wallet bundle as soon as a slot exists. */
export function WalletRootMount() {
  const hasSlots = useSyncExternalStore(
    slotStore.subscribe,
    () => slotStore.getSnapshot().length > 0,
    () => false
  );
  return hasSlots ? (
    <WalletErrorBoundary>
      <WalletRoot />
    </WalletErrorBoundary>
  ) : null;
}

/**
 * The wallet is optional: if its chunk fails to load (stale tab after a redeploy) or a wallet
 * SDK throws, only the wallet slots stay empty; the rest of the app keeps working.
 */
class WalletErrorBoundary extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("[wallet] wallet UI failed, continuing without it", error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function WalletSlot({ kind, props, className }: { kind: SlotKind; props: object; className?: string }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) slotStore.set({ id, kind, el: ref.current, props });
  }, [id, kind, props]);
  useEffect(() => () => slotStore.remove(id), [id]);
  // RainbowKit scopes its styles to [data-rk]; the slots sit outside its own root element (#133).
  return <div ref={ref} data-rk="" className={className} />;
}

export function WalletButton(props: React.ComponentProps<typeof ConnectButton>) {
  return <WalletSlot kind="button" props={props} className="min-h-10 min-w-10" />;
}

export function WalletSignIn() {
  return <WalletSlot kind="sign-in" props={EMPTY} className="min-h-10.5" />;
}

/** Own-profile wallet settings: link or unlink a wallet. */
export function WalletLink() {
  return <WalletSlot kind="link-wallet" props={EMPTY} className="min-h-10" />;
}

/** `onSongUpdated` gets the saved song after each mint step; keep it stable (useCallback). */
export function MintPanel(props: { song: Song; tracks: Track[]; onSongUpdated: (song: Song) => void }) {
  return <WalletSlot kind="mint" props={props} />;
}

const EMPTY = {};
