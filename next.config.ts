import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: "/healthz", destination: "/api/healthz" },
      { source: "/metrics", destination: "/api/metrics" },
      { source: "/debug/profile", destination: "/api/debug/profile" },
    ];
  },
};

export default nextConfig;
