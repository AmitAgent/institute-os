import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit reads its own font metrics from node_modules at run time, so it must not be bundled (ADR-0022).
  serverExternalPackages: ["pdfkit"],
  experimental: {
    // Homework and resource files (up to 10 MB) are uploaded through a server action so the server can check their
    // bytes before storing them (ADR-0030). The services enforce the 10 MB limit; this only lets the form through.
    serverActions: { bodySizeLimit: "11mb" },
  },
};

export default nextConfig;
