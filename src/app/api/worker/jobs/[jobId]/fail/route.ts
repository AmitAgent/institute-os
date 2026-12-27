import { z } from "zod";
import { getDb } from "@/lib/db";
import { failPromoRender } from "@/modules/ai-carryon";
import { noStore, workerRefusal } from "../../../auth";
import { acrossAllInstitutes, statusIsNot } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const body = z.object({
  lease: z.string().min(20).max(200),
  code: z.string().max(60),
});

/** POST: the worker could not render. The job is tried again or, after the last attempt, failed. */
async function handlePOST(
  request: Request,
  { params }: { params: Promise<{ jobId: string }> },
) {
  const refused = workerRefusal(request);
  if (refused) return refused;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return Response.json(
      { error: "bad_request" },
      { status: 400, headers: noStore },
    );
  const known = await failPromoRender(
    getDb(),
    (await params).jobId,
    parsed.data.lease,
    parsed.data.code,
  );
  return known
    ? Response.json({ result: "recorded" }, { headers: noStore })
    : Response.json({ error: "not_found" }, { status: 404, headers: noStore });
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST, {
  until: statusIsNot(404),
});
