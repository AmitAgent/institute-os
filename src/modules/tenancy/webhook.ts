import { getCurrentTenantResult } from "./current";

/**
 * The institute a webhook call is for (Phase 79, ADR-0091): the one whose host was called, exactly as for a page
 * (ADR-0003), never anything in the body. Unknown or suspended: 404. A database outage: 503, so the sender tries again.
 */
export async function webhookInstitute(): Promise<{ id: string } | Response> {
  const result = await getCurrentTenantResult();
  if (result.ok) return { id: result.config.id };
  const down = result.reason === "unavailable";
  return Response.json(
    { error: down ? "unavailable" : "not_found" },
    { status: down ? 503 : 404, headers: { "Cache-Control": "no-store" } },
  );
}
