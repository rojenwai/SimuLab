/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The engine and scenario packages ship raw TypeScript from src/.
  transpilePackages: ['@simulab/engine', '@simulab/scenarios'],

  webpack: (config) => {
    // Engine sources use ESM-correct `./foo.js` specifiers that resolve to
    // `./foo.ts` on disk. Webpack needs to be told; Node and Vite already know.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    };
    return config;
  },

  turbopack: {
    resolveExtensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.json'],
  },
};

export default nextConfig;
