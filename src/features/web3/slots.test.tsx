// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from "vitest";
import { StrictMode, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MintPanel, WalletButton, WalletSignIn } from "./lazy";
import { slotStore } from "./slots";
import type { Song } from "@/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const container = () => document.body.appendChild(document.createElement("div"));
const noop = () => {};
const kinds = () => slotStore.getSnapshot().map((s) => s.kind).sort();

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

describe("wallet slots", () => {
  it("registers each placeholder once under StrictMode, including two of the same kind", () => {
    root = createRoot(container());
    act(() =>
      root!.render(
        <StrictMode>
          <WalletButton showBalance={false} />
          <WalletButton showBalance />
          <WalletSignIn />
        </StrictMode>
      )
    );
    expect(kinds()).toEqual(["button", "button", "sign-in"]);
    const ids = slotStore.getSnapshot().map((s) => s.id);
    expect(new Set(ids).size).toBe(3);
    for (const s of slotStore.getSnapshot()) expect(s.el.isConnected).toBe(true);
  });

  it("updates props on rerender without re-registering, and skips unchanged props", () => {
    root = createRoot(container());
    const song = { id: 1 } as Song;
    act(() => root!.render(<MintPanel song={song} tracks={[]} onSongUpdated={noop} />));
    const first = slotStore.getSnapshot();
    act(() => root!.render(<MintPanel song={song} tracks={first[0] ? (first[0].props as { tracks: [] }).tracks : []} onSongUpdated={noop} />));
    expect(slotStore.getSnapshot()).toBe(first); // same props: no new snapshot, no re-render
    const song2 = { id: 2 } as Song;
    act(() => root!.render(<MintPanel song={song2} tracks={[]} onSongUpdated={noop} />));
    const [slot] = slotStore.getSnapshot();
    expect(slotStore.getSnapshot()).toHaveLength(1);
    expect(slot.id).toBe(first[0].id);
    expect((slot.props as { song: Song }).song.id).toBe(2);
  });

  it("marks each slot as a RainbowKit root, or the wallet buttons in it have no styles (#133)", () => {
    root = createRoot(container());
    act(() => root!.render(<WalletButton />));
    expect(slotStore.getSnapshot()[0].el.hasAttribute("data-rk")).toBe(true);
  });

  it("removes slots on unmount", () => {
    root = createRoot(container());
    act(() => root!.render(<WalletSignIn />));
    expect(kinds()).toEqual(["sign-in"]);
    act(() => root!.render(<div />));
    expect(slotStore.getSnapshot()).toEqual([]);
  });
});
