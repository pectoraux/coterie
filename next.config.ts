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
  // Memory-constrained environments (4GB sandbox, containers, CI):
  // disable worker threads + cap CPU usage to prevent OOM kills during
  // page-data collection. Each worker thread forks the full Node heap,
  // which on a 122-model Prisma schema + 70+ API routes quickly exhausts
  // 4GB. Single-threaded mode is slower but stable.
  experimental: {
    workerThreads: false,
    cpus: 1,
  },
};

export default nextConfig;
