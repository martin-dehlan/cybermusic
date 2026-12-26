// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Song, Track } from "@/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// No wallet and no chain here: the contract hook says what a confirmed transaction would.
const chain = vi.hoisted(() => ({ isSuccess: false, txHash: undefined as string | undefined }));
vi.mock("wagmi", () => ({ useAccount: () => ({ isConnected: true }) }));
vi.mock("@rainbow-me/rainbowkit", () => ({ ConnectButton: () => null }));
vi.mock("@/features/web3/hooks/useContract", () => ({
  useContract: () => ({ mint: vi.fn(), isPending: false, isConfirming: false, ...chain }),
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
