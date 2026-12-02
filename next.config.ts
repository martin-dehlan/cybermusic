import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next is pinned to what @opennextjs/cloudflare supports (16.4.6; 16.5 breaks the Worker, #2).
  // Don't have Next's CLI tell agents to upgrade.
  experimental: { agentUpgrade: false },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "gateway.pinata.cloud",
      },
    ],
  },
};

export default nextConfig;
