import type { NextConfig } from "next";

const apiOrigin = process.env.SLATE_API_ORIGIN ?? "http://127.0.0.1:3848";

const nextConfig: NextConfig = {
  agentRules: false,
  devIndicators: false,
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiOrigin}/:path*`,
      },
    ];
  },
};

export default nextConfig;
