import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // packages/shared ships TypeScript source; let Next.js compile it.
  transpilePackages: ["@this-or-this/shared"],
  cacheComponents: true,
  partialPrefetching: true,
  // The link preview image reads its fonts from disk at runtime; make sure hosting bundles them.
  outputFileTracingIncludes: {
    "/polls/[id]/opengraph-image": ["./assets/fonts/**"],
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

export default nextConfig;
