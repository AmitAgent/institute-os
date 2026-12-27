import { z } from "zod";
import { getDb } from "@/lib/db";
import { completePromoRender } from "@/modules/ai-carryon";
import { noStore, workerRefusal } from "../../../auth";
import { acrossAllInstitutes, statusIsNot } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const body = z.object({
  lease: z.string().min(20).max(200),
  width: z.number().int().min(1).max(10000),
  height: z.number().int().min(1).max(10000),
  durationMs: z.number().int().min(1).max(3_600_000),
  burnedIn: z.boolean(),
});

/** POST: the worker reports a finished video it has written to the output link. 404 for an unknown job or lease. */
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
  const { lease, ...report } = parsed.data;
  const result = await completePromoRender(
    getDb(),
    (await params).jobId,
    lease,
    report,
  );
  if (result === "unknown")
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  return Response.json({ result }, { headers: noStore });
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST, {
  until: statusIsNot(404),
});
