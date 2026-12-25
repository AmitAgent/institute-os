import { getProviderAuth } from "@/modules/super-admin/auth";
import { isSuperAdminRequest } from "@/modules/super-admin/host";

// The provider's own sign-in (Phase 80, ADR-0092). On any other host it does not exist.
export const dynamic = "force-dynamic";

async function handle(request: Request) {
  if (!(await isSuperAdminRequest()))
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  return getProviderAuth().handler(request);
}

export { handle as GET, handle as POST };
