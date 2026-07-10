/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The engine and scenario packages ship raw TypeScript from src/.
  transpilePackages: ['@simulab/engine', '@simulab/scenarios'],
};

export default nextConfig;
