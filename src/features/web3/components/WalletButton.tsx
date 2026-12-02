"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { WalletProviders } from "./WalletProviders";

export default function WalletButton(props: React.ComponentProps<typeof ConnectButton>) {
  return (
    <WalletProviders>
      <ConnectButton {...props} />
    </WalletProviders>
  );
}
