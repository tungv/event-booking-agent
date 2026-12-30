import { resolve } from "node:path";
import type { NextConfig } from "next";

const standIn = (file: string) => `./design/stand-ins/${file}`;

/**
 * Points everything that needs a network at a stand-in. Only the bundler of
 * `next dev` knows about them (see next.config.ts), so the app itself has no
 * switch that turns authentication off, and a build can't include one.
 */
export function withDesign(config: NextConfig, server: string): NextConfig {
  return {
    ...config,
    cacheHandlers: { default: resolve(standIn("cache-handler.mjs")) },
    images: {
      ...config.images,
      dangerouslyAllowLocalIP: true,
      remotePatterns: [
        ...(config.images?.remotePatterns ?? []),
        new URL("/images/**", server),
      ],
    },
    turbopack: {
      ...config.turbopack,
      resolveAlias: {
        "@clerk/nextjs": standIn("clerk.tsx"),
        "@clerk/nextjs/server": standIn("clerk-server.ts"),
        "@vercel/blob": standIn("blob.ts"),
        "@/app/fonts": standIn("fonts.ts"),
        "@/app/agentops/font": standIn("ops-font.ts"),
        "@/agent/model": standIn(
          process.env.DESIGN_INVESTIGATOR === "live"
            ? "live-investigator.ts"
            : "model.ts",
        ),
        "@/shopify/factory": standIn("shopify.ts"),
      },
    },
    rewrites: async () => [
      { source: "/__design/people", destination: `${server}/people` },
    ],
  };
}
