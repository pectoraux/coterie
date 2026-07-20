import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  // Turbopack needs to know the project root so it can resolve `next/package.json`
  // from any sub-directory (e.g. `src/app`). Without this, Turbopack occasionally
  // panics with "Next.js package not found" when instrumentation or proxy.ts is
  // being compiled lazily on the first request.
  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;
