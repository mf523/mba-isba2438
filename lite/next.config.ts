import type { NextConfig } from "next";

/**
 * ClaimAtlas Lite is built on its own, as a static export with no server.
 * `npm run lite:build` writes the site to lite/out/.
 */
const nextConfig: NextConfig = {
  output: "export",
  // Plain files (index.html, 404.html) so any static host can serve them.
  trailingSlash: false,
  images: { unoptimized: true },
  poweredByHeader: false,
};

export default nextConfig;
