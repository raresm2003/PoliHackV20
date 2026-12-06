import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Bundle the shared contracts workspace package with the app. Its exports
  // point at dist/, which the predev/prebuild scripts build first.
  transpilePackages: ["@vacation/contracts"],
  devIndicators: false,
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
