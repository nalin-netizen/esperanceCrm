import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A second `next dev` (e.g. a verification server) must not share the build
  // cache of the one already running: set NEXT_DIST_DIR to isolate it.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@esperance/ba"],
  // `npm run dev:turbo` only: @esperance/ba is linked from ../ba, which lies
  // outside Fe/, so Turbopack must treat the monorepo folder as its root.
  turbopack: {
    root: path.join(__dirname, "..")
  },
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-select",
      "@radix-ui/react-tabs",
      "@radix-ui/react-tooltip"
    ]
  },
  // Development only (ignored by `next build`/`next start`). Next's defaults keep
  // just 5 compiled pages for 60s; EOS has 20+ sidebar routes, each pulling
  // ~4,100 modules via @esperance/ba, so nearly every sidebar click in
  // `next dev` triggered a 3–10s recompile. Keep compiled pages warm instead.
  onDemandEntries: {
    maxInactiveAge: 60 * 60 * 1000,
    pagesBufferLength: 50
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
        ]
      }
    ];
  }
};

export default nextConfig;
