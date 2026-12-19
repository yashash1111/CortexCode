import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  serverExternalPackages: ['pdf-parse'],
  async rewrites() {
    const defaultBackendUrl =
      process.env.VERCEL === '1'
        ? 'https://cortexcode-api-8t3c.onrender.com'
        : 'http://localhost:3001';
    const rawBackendUrl = (process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL || defaultBackendUrl)
      .trim()
      .replace(/^["']|["']$/g, '')
      .replace(/\/+$/, '');
    const backendUrl =
      rawBackendUrl.startsWith('http://') || rawBackendUrl.startsWith('https://')
        ? rawBackendUrl
        : `https://${rawBackendUrl}`;
    return [
      {
        source: '/api/auth/:path*',
        destination: `${backendUrl}/api/auth/:path*`,
      },
      {
        source: '/api/profile/:path*',
        destination: `${backendUrl}/api/profile/:path*`,
      },
      {
        source: '/api/profile',
        destination: `${backendUrl}/api/profile`,
      },
      {
        source: '/api/repositories/:path*',
        destination: `${backendUrl}/api/repositories/:path*`,
      },
      {
        source: '/api/workspaces/:path*',
        destination: `${backendUrl}/api/workspaces/:path*`,
      },
      {
        source: '/api/upload/:path*',
        destination: `${backendUrl}/api/upload/:path*`,
      },
      {
        source: '/api/jobs/:path*',
        destination: `${backendUrl}/api/jobs/:path*`,
      },
      {
        source: '/api/docs/:path*',
        destination: `${backendUrl}/api/docs/:path*`,
      },
      {
        source: '/api/github/:path*',
        destination: `${backendUrl}/api/github/:path*`,
      },
      {
        source: '/api/github-intel/:path*',
        destination: `${backendUrl}/api/github-intel/:path*`,
      },
      {
        source: '/api/conversations',
        destination: `${backendUrl}/api/conversations`,
      },
      {
        source: '/api/conversations/:path*',
        destination: `${backendUrl}/api/conversations/:path*`,
      },
      {
        source: '/api/chat/:path*',
        destination: `${backendUrl}/api/chat/:path*`,
      },
      {
        source: '/api/mock-interviews/:path*',
        destination: `${backendUrl}/api/mock-interviews/:path*`,
      },
      {
        source: '/api/resume-analyzer/:path*',
        destination: `${backendUrl}/api/resume-analyzer/:path*`,
      },
      {
        source: '/api/admin/:path*',
        destination: `${backendUrl}/api/admin/:path*`,
      },
      {
        source: '/api/images/:path*',
        destination: `${backendUrl}/api/images/:path*`,
      },
      {
        source: '/api/billing/:path*',
        destination: `${backendUrl}/api/billing/:path*`,
      },
      {
        source: '/api/notifications',
        destination: `${backendUrl}/api/notifications`,
      },
      {
        source: '/api/notifications/:path*',
        destination: `${backendUrl}/api/notifications/:path*`,
      },
      {
        source: '/api/support',
        destination: `${backendUrl}/api/support`,
      },
      {
        source: '/api/support/:path*',
        destination: `${backendUrl}/api/support/:path*`,
      },
      {
        source: '/api/ai/:path*',
        destination: `${backendUrl}/api/ai/:path*`,
      },
      {
        source: '/api/memories',
        destination: `${backendUrl}/api/memories`,
      },
      {
        source: '/api/memories/:path*',
        destination: `${backendUrl}/api/memories/:path*`,
      },
      {
        source: '/api/assessments',
        destination: `${backendUrl}/api/assessments`,
      },
      {
        source: '/api/assessments/:path*',
        destination: `${backendUrl}/api/assessments/:path*`,
      },
      {
        source: '/api/backend-health',
        destination: `${backendUrl}/health`,
      },
    ];
  },
};

export default nextConfig;
