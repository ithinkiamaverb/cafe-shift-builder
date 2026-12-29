import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pg and pglite are server-only native-ish deps; keep them external to the bundle
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
};

export default nextConfig;
