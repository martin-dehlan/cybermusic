// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Song, Track } from "@/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// No wallet and no chain here: the contract hook says what a confirmed transaction would.
const chain = vi.hoisted(() => ({
  isSuccess: false,
  txHash: undefined as string | undefined,
  wrongNetwork: false,
  switchFailed: false,
  isConfirming: false,
}));
const switchNetwork = vi.hoisted(() => vi.fn());
vi.mock("wagmi", () => ({ useAccount: () => ({ isConnected: true }) }));
vi.mock("@rainbow-me/rainbowkit", () => ({ ConnectButton: () => null }));
vi.mock("@/features/web3/hooks/useContract", () => ({
  useContract: () => ({ mint: vi.fn(), switchNetwork, isSwitching: false, isPending: false, ...chain }),
}));

import { CreateNFT } from "./CreateNFT";

const song = { id: 7, name: "S", status: "meta", metaUrl: "https://x/ipfs/meta", creatorId: "o" } as Song;
const tracks = [{ id: 1, songId: 7, ipfsUrl: "https://x/ipfs/take" }] as Track[];

describe("CreateNFT after a mint (#106)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    chain.isSuccess = true;
    chain.txHash = "0xabc";
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("reports the mint once and hands the saved song to the page", async () => {
    const saved = { ...song, status: "minted" };
    const fetchMock = vi.fn(async () => Response.json(saved));
    vi.stubGlobal("fetch", fetchMock);
    const onSongUpdated = vi.fn();
    await act(async () => root.render(<CreateNFT song={song} tracks={tracks} onSongUpdated={onSongUpdated} />));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(onSongUpdated).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("reports the mint once even when the page passes a new callback on every render", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ...song, status: "minted" }));
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 3; i++)
      await act(async () => root.render(<CreateNFT song={song} tracks={tracks} onSongUpdated={() => {}} />));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not claim a mint the server did not save", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const onSongUpdated = vi.fn();
    await act(async () => root.render(<CreateNFT song={song} tracks={tracks} onSongUpdated={onSongUpdated} />));
    expect(onSongUpdated).not.toHaveBeenCalled();
  });

  it("keeps the success message and the transaction link once the song says minted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    const minted = { ...song, status: "minted" } as Song;
    await act(async () => root.render(<CreateNFT song={minted} tracks={tracks} onSongUpdated={() => {}} />));
    expect(container.textContent).toContain("Your NFT was minted");
    expect(container.querySelector('a[href="https://sepolia.basescan.org/tx/0xabc"]')).not.toBeNull();
  });

  it("shows only the plain notice when the song was minted earlier", async () => {
    chain.isSuccess = false;
    chain.txHash = undefined;
    const minted = { ...song, status: "minted" } as Song;
    await act(async () => root.render(<CreateNFT song={minted} tracks={tracks} onSongUpdated={() => {}} />));
    expect(container.textContent).toBe("This song is minted as an NFT.");
  });
});

describe("CreateNFT on another network (#140)", () => {
  let container: HTMLDivElement;
  let root: Root;
  const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === name);
  const render = () => act(async () => root.render(<CreateNFT song={song} tracks={tracks} onSongUpdated={() => {}} />));

  beforeEach(() => {
    Object.assign(chain, { isSuccess: false, txHash: undefined, wrongNetwork: true });
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    Object.assign(chain, { wrongNetwork: false, switchFailed: false, isConfirming: false });
  });

  it("offers the switch and no mint", async () => {
    await render();
    expect(button("Mint NFT")).toBeUndefined();
    act(() => button("Switch to Base Sepolia")!.click());
    expect(switchNetwork).toHaveBeenCalledOnce();
  });

  it("says so when the wallet did not switch", async () => {
    chain.switchFailed = true;
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("The network was not switched");
    expect(button("Mint NFT")).toBeUndefined();
  });

  it("keeps showing a sent mint when the wallet changes network meanwhile", async () => {
    chain.isConfirming = true;
    await render();
    expect(button("Confirming...")?.disabled).toBe(true);
    expect(button("Switch to Base Sepolia")).toBeUndefined();
  });
});
