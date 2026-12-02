"use client";

import dynamic from "next/dynamic";

// The only entry points to wallet UI. `ssr: false` keeps wagmi, RainbowKit and the wallet SDKs
// out of the server bundle: they render in the browser only.
const placeholder = () => <div className="h-10" aria-hidden />;

export const WalletButton = dynamic(() => import("./components/WalletButton"), {
  ssr: false,
  loading: placeholder,
});
export const WalletSignIn = dynamic(() => import("./components/WalletSignIn"), {
  ssr: false,
  loading: placeholder,
});
export const MintPanel = dynamic(() => import("./components/MintPanel"), { ssr: false });
