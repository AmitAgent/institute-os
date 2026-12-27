import { NextResponse, type NextRequest } from "next/server";
import { devPagesAllowed } from "@/lib/dev-pages";
import {
  classifyPath,
  hasSessionCookie,
} from "@/modules/identity-access/routes";
import { signInUrl } from "@/modules/identity-access/redirect";

/**
 * Edge gate (README §31.2). It runs before any page or API code and answers anonymous visitors:
 *  - /dev/* (component showcase) is a real 404 unless APP_ENV is local or test, and always in production builds.
 *  - /admin, /parent, /student without a session cookie -> redirect to /sign-in?next=...
 *  - private /api/* without a session cookie -> 401 JSON. /api/auth/* stays open (see routes.ts).
 * This is only a cheap presence check. The database-validated check is requirePermission() /
 * requireApiPermission() (session + institute membership + permission), which every protected layout,
 * page and handler also calls.
 */
export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const kind = classifyPath(pathname);

  if (kind === "dev") {
    if (!devPagesAllowed()) {
      return new NextResponse("Not found", { status: 404 });
    }
    return NextResponse.next();
  }

  if (kind === "protected-page" || kind === "private-api") {
    if (!hasSessionCookie((name) => request.cookies.get(name)?.value)) {
      if (kind === "private-api") {
        return NextResponse.json(
          { error: "unauthenticated" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        );
      }
      const target = request.nextUrl.clone();
      const url = signInUrl(`${pathname.replace(/\/{2,}/g, "/")}${search}`);
      const [path, query] = url.split("?");
      target.pathname = path!;
      target.search = query ? `?${query}` : "";
      return NextResponse.redirect(target);
    }
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dev/:path*",
    "/admin/:path*",
    "/parent/:path*",
    "/student/:path*",
    "/api/:path*",
  ],
};
