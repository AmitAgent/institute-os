import { getAuth } from "@/modules/identity-access/auth";

// Better Auth endpoints (sign-in, sign-out, session, password reset). Sign-up is disabled in the config.
export const dynamic = "force-dynamic";

export function GET(request: Request) {
  return getAuth().handler(request);
}

export function POST(request: Request) {
  return getAuth().handler(request);
}
