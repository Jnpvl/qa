import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1", "**.devtunnels.ms"],
  async rewrites() {
    // Server-only proxy target. Browser keeps apiBase="" so fetches stay same-origin.
    const defaultTarget =
      process.env.NODE_ENV === "production"
        ? "https://qa-api.161-35-59-139.sslip.io"
        : "http://127.0.0.1:4000"
    const apiTarget = (process.env.QA_API_PROXY_TARGET ?? defaultTarget).replace(/\/$/, "")
    return [{ source: "/api/:path*", destination: `${apiTarget}/api/:path*` }]
  },
  // Bottom-right avoids covering sidebar session controls and left-side case rows.
  devIndicators: { position: "bottom-right" },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
