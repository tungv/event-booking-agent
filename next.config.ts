import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";
import { withDesign } from "./design/next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "*.public.blob.vercel-storage.com" },
    ],
  },
  experimental: {
    // Vercel Functions accept up to 4.5 MB. See src/lib/media.ts.
    serverActions: { bodySizeLimit: "4.5mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default (phase: string) => {
  // Set by `bun run design`. A build ignores it.
  const design = process.env.DESIGN_SERVER;
  return design && phase === PHASE_DEVELOPMENT_SERVER
    ? withDesign(nextConfig, design)
    : nextConfig;
};
