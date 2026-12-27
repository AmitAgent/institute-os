import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // pdfkit reads its own font metrics from node_modules at run time, so it must not be bundled (ADR-0022).
  serverExternalPackages: ["pdfkit"],
  // The assistant's help articles are read from disk at run time (Phase 52, ADR-0060), so they ship with the server.
  outputFileTracingIncludes: {
    "/admin/**": ["./src/modules/assistant/help/**/*.md"],
    // The worker is sent the institute's logo; one that ships with the app is read from disk (ADR-0101).
    "/api/worker/**": ["./public/tenants/**/*"],
    // The app icons are drawn from the same file (ADR-0103).
    "/branding/app-icon/**": ["./public/tenants/**/*"],
  },
  experimental: {
    // Homework and resource files (up to 10 MB) are uploaded through a server action so the server can check their
    // bytes before storing them (ADR-0030). The services enforce the 10 MB limit; this only lets the form through.
    serverActions: { bodySizeLimit: "11mb" },
  },
};

export default nextConfig;
