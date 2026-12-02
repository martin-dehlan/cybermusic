/** SIWE constants shared by the browser (message building) and the server (verification). */

/** Chains a SIWE message may name: Base Sepolia (testnet, the target) and Base. */
export const SIWE_CHAIN_IDS = [84532, 8453] as const;

/**
 * What a proof is for. The statement is part of the signed message, so a sign-in proof
 * cannot be redeemed to link a wallet, and the other way round.
 */
export const SIWE_STATEMENTS = {
  "sign-in": "Sign in to Cybermusic.",
  "link-wallet": "Link this wallet to my Cybermusic account.",
} as const;
export type SiwePurpose = keyof typeof SIWE_STATEMENTS;
