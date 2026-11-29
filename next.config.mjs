/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  typedRoutes: true,
  webpack(config, { isServer }) {
    // Cloudflare resolves this Worker-only module at runtime. Keep it external
    // during the generic Next.js CI build so webpack does not try to load its
    // special cloudflare: URI scheme.
    if (isServer) {
      config.externals = config.externals || [];
      config.externals.push("cloudflare:workers");
    }
    return config;
  },
};

export default nextConfig;
