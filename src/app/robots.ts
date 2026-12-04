import type { MetadataRoute } from "next";

/**
 * Search engines may index the public website only. Staff, parent and student areas, the sign-in pages and the
 * API are disallowed. This is a courtesy for crawlers, not access control: those areas are protected by sign-in.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin",
          "/parent",
          "/student",
          "/api",
          "/sign-in",
          "/forgot-password",
          "/reset-password",
          "/no-access",
        ],
      },
    ],
  };
}
