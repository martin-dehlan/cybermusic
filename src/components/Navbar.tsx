"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { WalletButton } from "@/features/web3/lazy";
import { signOut } from "next-auth/react";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { NotificationBell } from "@/features/social/components/NotificationBell";

// A constant, so the wallet slot does not see new props on every render.
const SIGNED_OUT_ACCOUNT = { smallScreen: "avatar", largeScreen: "full" } as const;

export function Navbar() {
  const { isLoggedIn, userName, userId, session } = useAuth();
  const pathname = usePathname();

  return (
    <nav className="border-b border-zinc-800 bg-black/80 backdrop-blur-sm sticky top-0 z-50">
      <div className="max-w-7xl mx-auto px-3 sm:px-4 flex items-center justify-between h-16">
        <div className="flex items-center gap-6">
          <Link href="/" className="text-lg sm:text-xl font-bold tracking-tight">
            Cybermusic
          </Link>
          {isLoggedIn && (
            <div className="hidden sm:flex items-center gap-4 text-sm">
              <Link
                href="/main"
                className={`transition ${
                  pathname === "/main"
                    ? "text-white font-medium"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Dashboard
              </Link>
              <Link
                href="/discover"
                className={`transition ${
                  pathname === "/discover"
                    ? "text-white font-medium"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                Discover
              </Link>
            </div>
          )}
        </div>

        {/* Tight on phones: bell, network, account and logout have to fit 360 px. The network
            button stays, because it is where RainbowKit warns about a wrong network. */}
        <div className="flex items-center gap-1 sm:gap-3">
          <NotificationBell />
          <WalletButton
            label={isLoggedIn ? "Connect" : "Connect Wallet"}
            showBalance={false}
            chainStatus="icon"
            accountStatus={isLoggedIn ? "avatar" : SIGNED_OUT_ACCOUNT}
          />
          {isLoggedIn && userName && userId && (
            <Link
              href={`/profile/${userId}`}
              title={userName}
              className="text-sm text-zinc-400 hover:text-white transition hidden sm:block max-w-12 md:max-w-32 truncate"
            >
              {userName}
            </Link>
          )}
          {session && (
            <button
              onClick={() => signOut()}
              aria-label="Logout"
              title="Logout"
              className="min-h-6 min-w-6 flex items-center justify-center text-sm text-zinc-500 hover:text-white transition"
            >
              <svg aria-hidden="true" className="w-5 h-5 sm:hidden" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9" />
              </svg>
              <span className="hidden sm:inline">Logout</span>
            </button>
          )}
        </div>
      </div>
    </nav>
  );
}
