import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The discussion board was switched off in December 2026. Its pages and
  // server actions are gone; anyone following an old link or bookmark is
  // sent to /login, which the proxy forwards to their own landing page
  // (students → /dashboard, admins → /admin). Temporary (307) on purpose so
  // browsers don't cache it if the board is ever restored.
  async redirects() {
    return [
      {
        source: "/discussion/:path*",
        destination: "/login",
        permanent: false,
      },
    ];
  },
  images: {
    // Landing-page images uploaded via /admin/landing are served as
    // Supabase signed URLs. Without this allowlist, next/image throws
    // "hostname not configured" and the public homepage 500s the moment
    // the first image is uploaded. No `search` key on purpose — signed
    // URLs carry a ?token= query string that must be allowed through.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/**",
      },
    ],
  },
};

export default nextConfig;
