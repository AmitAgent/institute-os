import { getDb } from "@/lib/db";
import { claimPromoRender } from "@/modules/ai-carryon";
import { promoPorts } from "@/modules/promo-sources";
import { recordHeartbeat } from "@/modules/operations/health";
import { absolute, noStore, workerRefusal } from "../auth";
import { acrossAllInstitutes, statusIsNot } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST: the render worker takes one job (ADR-0044). 200 with the job, its lease, the storyboard and signed links
 * (read the photos, write the video), or 204 when there is nothing to do.
 */
async function handlePOST(request: Request) {
  const refused = workerRefusal(request);
  if (refused) return refused;
  const claim = await claimPromoRender(getDb(), promoPorts);
  await recordHeartbeat(getDb(), "worker.render", { claimed: claim ? 1 : 0 });
  if (!claim) return new Response(null, { status: 204, headers: noStore });
  return Response.json(
    {
      ...claim,
      scenes: claim.scenes.map((scene) => ({
        ...scene,
        imageUrl: scene.imageUrl && absolute(scene.imageUrl, request),
      })),
      outputUrl: absolute(claim.outputUrl, request),
    },
    { headers: noStore },
  );
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST, {
  until: statusIsNot(204),
});
