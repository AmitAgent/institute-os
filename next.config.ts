import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit reads its own font metrics from node_modules at run time, so it must not be bundled (ADR-0022).
  serverExternalPackages: ["pdfkit"],
};

export default nextConfig;
