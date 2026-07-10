/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The engine and scenario packages ship raw TypeScript from src/.
  transpilePackages: ['@simulab/engine', '@simulab/render', '@simulab/scenarios'],

  /**
   * Webpack and Turbopack write incompatible client-reference manifests. Point
   * them at different build directories, or running one after the other leaves
   * the second reading the first's chunk ids -- which surfaces as the very
   * unhelpful "Could not find the module .../global-error.js#default in the
   * React Client Manifest. This is probably a bug in the React Server
   * Components bundler."
   *
   * `npm run dev:turbo` sets NEXT_DIST_DIR; everything else uses `.next`.
   */
  distDir: process.env.NEXT_DIST_DIR || '.next',
};

export default nextConfig;
