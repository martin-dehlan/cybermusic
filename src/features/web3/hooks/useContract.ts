"use client";

import { useCallback, useEffect } from "react";
import { useAccount, useSwitchChain, useWriteContract, useWaitForTransactionReceipt } from "wagmi";
import { parseAbi } from "viem";
import { MINT_CHAIN } from "@/features/web3/config/wagmi";

const CONTRACT_ADDRESS = process.env
  .NEXT_PUBLIC_CONTRACT_ADDRESS as `0x${string}`;

const abi = parseAbi([
  "function mint(string calldata metadataUri, uint256 quantity) external returns (uint256)",
  "function uri(uint256 tokenId) external view returns (string memory)",
  "function totalMinted() external view returns (uint256)",
  "event SongMinted(uint256 indexed tokenId, address indexed minter, string metadataUri, uint256 quantity)",
]);

export function useContract() {
  // The wallet's own network, also when it is one the app doesn't know.
  const { chainId } = useAccount();
  const wrongNetwork = chainId !== MINT_CHAIN.id;
  const { switchChain, isPending: isSwitching, isError: switchFailed, reset: resetSwitch } = useSwitchChain();
  const switchNetwork = useCallback(() => switchChain({ chainId: MINT_CHAIN.id }), [switchChain]);
  // A refused switch is history once the wallet is on the right network.
  useEffect(() => {
    if (!wrongNetwork) resetSwitch();
  }, [wrongNetwork, resetSwitch]);

  const { writeContract, data: hash, isPending } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({
    hash,
    chainId: MINT_CHAIN.id,
  });

  const mint = useCallback(
    (metadataUri: string, quantity: number) => {
      if (wrongNetwork) return;
      writeContract({
        // With this, viem asks the wallet for its network again right before sending and refuses any other.
        chainId: MINT_CHAIN.id,
        address: CONTRACT_ADDRESS,
        abi,
        functionName: "mint",
        args: [metadataUri, BigInt(quantity)],
      });
    },
    [writeContract, wrongNetwork]
  );

  return {
    mint,
    wrongNetwork,
    switchNetwork,
    isSwitching,
    switchFailed,
    isPending,
    isConfirming,
    isSuccess,
    txHash: hash,
  };
}
