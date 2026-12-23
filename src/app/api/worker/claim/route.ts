import { getDb } from "@/lib/db";
import { claimRenderJob } from "@/modules/ai-carryon";
import { recordHeartbeat } from "@/modules/operations/health";
import { absolute, noStore, workerRefusal } from "../auth";
import { acrossAllInstitutes, statusIsNot } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST: the render worker takes one job (ADR-0044). 200 with the job, its lease and two signed links (read the
 * recording, write the clip), or 204 when there is nothing to do.
 */
async function handlePOST(request: Request) {
  const refused = workerRefusal(request);
  if (refused) return refused;
  const claim = await claimRenderJob(getDb());
  await recordHeartbeat(getDb(), "worker.render", { claimed: claim ? 1 : 0 });
  if (!claim) return new Response(null, { status: 204, headers: noStore });
  return Response.json(
    {
      ...claim,
      sourceUrl: absolute(claim.sourceUrl, request),
      outputUrl: absolute(claim.outputUrl, request),
    },
    { headers: noStore },
  );
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST, {
  until: statusIsNot(204),
});
