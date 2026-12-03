import { NextResponse } from "next/server";

// /dev/* pages (component showcase) exist for development only.
// In production builds they return a real 404.
export function middleware() {
  if (process.env.NODE_ENV === "production") {
    return new NextResponse("Not found", { status: 404 });
  }
  return NextResponse.next();
}

export const config = { matcher: "/dev/:path*" };
