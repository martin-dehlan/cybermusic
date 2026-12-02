import { z } from "zod";

/** A SIWE proof: the EIP-4361 message as signed, and its signature. */
export const siweProofSchema = z.object({
  message: z.string().min(1).max(4000),
  // Up to ~20k chars: ERC-6492 signatures of undeployed smart wallets carry deploy data.
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/).max(20000),
});

/** Linking a wallet needs proof of control, not just an address. */
export const connectWalletSchema = siweProofSchema;
