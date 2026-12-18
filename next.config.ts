import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [{ source: '/faq', destination: '/how-it-works', permanent: false }];
  },
};

export default nextConfig;
