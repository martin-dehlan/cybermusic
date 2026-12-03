import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Next is pinned to what @opennextjs/cloudflare supports (16.4.6; 16.5 breaks the Worker, #2).
  // Don't have Next's CLI tell agents to upgrade.
  experimental: { agentUpgrade: false },
  // Guardrail 1 from #2: pages are prerendered shells that fetch on the client, so no page is
  // server-rendered per request (Worker CPU). /profile is one static page; it reads the id
  // from the URL in the browser, and links keep their /profile/<id> form.
  async rewrites() {
    return [{ source: "/profile/:id", destination: "/profile" }];
  },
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
