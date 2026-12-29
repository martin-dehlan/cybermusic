// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wallet = vi.hoisted(() => ({ chainId: undefined as number | undefined }));
const writeContract = vi.hoisted(() => vi.fn());
const switchChain = vi.hoisted(() => vi.fn());
const resetSwitch = vi.hoisted(() => vi.fn());
const receipt = vi.hoisted(() => vi.fn(() => ({ isLoading: false, isSuccess: false })));
vi.mock("wagmi", async (original) => ({
  ...(await original<typeof import("wagmi")>()),
  useAccount: () => wallet,
  useSwitchChain: () => ({ switchChain, isPending: false, isError: false, reset: resetSwitch }),
  useWriteContract: () => ({ writeContract, isPending: false }),
  useWaitForTransactionReceipt: receipt,
}));

import { config } from "@/features/web3/config/wagmi";
import { useContract } from "./useContract";

const SEPOLIA = 84532;
let contract: ReturnType<typeof useContract>;
function Probe({ report }: { report: (c: ReturnType<typeof useContract>) => void }) {
  report(useContract());
  return null;
}

describe("useContract is tied to the test network (#140)", () => {
  let root: Root;
  const render = (chainId: number | undefined) => {
    wallet.chainId = chainId;
    act(() => root.render(<Probe report={(c) => (contract = c)} />));
  };
  beforeEach(() => {
    vi.clearAllMocks();
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => act(() => root.unmount()));

  it("knows Base Sepolia and no other network", () => {
    expect(config.chains.map((c) => c.id)).toEqual([SEPOLIA]);
  });

  it.each([8453, 1, undefined])("sends nothing while the wallet is on %s, and can ask it to switch", (chainId) => {
    render(chainId);
    expect(contract.wrongNetwork).toBe(true);
    contract.mint("ipfs://meta", 1);
    expect(writeContract).not.toHaveBeenCalled();
    contract.switchNetwork();
    expect(switchChain).toHaveBeenCalledExactlyOnceWith({ chainId: SEPOLIA });
  });

  it("forgets a refused switch only once the wallet is on the test network", () => {
    render(8453);
    expect(resetSwitch).not.toHaveBeenCalled();
    render(SEPOLIA);
    expect(resetSwitch).toHaveBeenCalledOnce();
  });

  it("names the network in the transaction and when it waits for the receipt", () => {
    render(SEPOLIA);
    contract.mint("ipfs://meta", 2);
    expect(writeContract).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ chainId: SEPOLIA, functionName: "mint", args: ["ipfs://meta", BigInt(2)] })
    );
    expect(receipt).toHaveBeenCalledWith(expect.objectContaining({ chainId: SEPOLIA }));
  });
});
