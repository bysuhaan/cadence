import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@tracker/shared'],
  async rewrites() {
    const target = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
    return [
      {
        source: '/api/:path*',
        destination: `${target}/api/:path*`,
      },
      {
        source: '/health',
        destination: `${target}/health`,
      },
    ];
  },
};

export default nextConfig;
