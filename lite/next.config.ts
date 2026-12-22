import type { NextConfig } from "next";

const basePath = process.env.CLAIMATLAS_LITE_BASE_PATH ?? "";

if (basePath && !/^\/[A-Za-z0-9._/-]+$/.test(basePath)) {
  throw new Error("CLAIMATLAS_LITE_BASE_PATH must be empty or an absolute URL path");
}

/**
 * ClaimAtlas Lite is built on its own, as a static export with no server.
 * `npm run lite:build` writes the site to lite/out/.
 */
const nextConfig: NextConfig = {
  output: "export",
  // GitHub project Pages serves the preview below /<repository>. Local builds
  // keep the root path so the downloaded artifact still works on any host.
  basePath,
  // Plain files (index.html, 404.html) so any static host can serve them.
  trailingSlash: false,
  images: { unoptimized: true },
  poweredByHeader: false,
};

export default nextConfig;
