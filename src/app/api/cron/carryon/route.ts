import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { bearerMatches } from "@/jobs/auth";
import {
  promoTick,
  purgeOldChat,
  refreshProcessingUploads,
} from "@/modules/ai-carryon";
import { promoPorts } from "@/modules/promo-sources";
import { acrossAllInstitutes } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

/**
 * CarryON's background work (ADR-0039, narrowed by ADR-0101): one bounded pass, called by the host's cron (every
 * minute is fine) with `Authorization: Bearer <CRON_SECRET>`. 404 without a secret, 401 with a wrong one. Answers
 * counts only. Each part is bounded and a failure in one does not stop the others. It never uploads or publishes.
 */
async function handlePOST(request: Request) {
  const secret = getEnv().CRON_SECRET;
  if (!secret)
    return Response.json(
      { error: "not_found" },
      { status: 404, headers: noStore },
    );
  if (!bearerMatches(request.headers.get("authorization"), secret))
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: noStore },
    );
  const db = getDb();
  const settle = async <T>(work: () => Promise<T>) => {
    try {
      return await work();
    } catch {
      return { error: true };
    }
  };
  const uploads = await settle(() =>
    refreshProcessingUploads(db, { limit: 10 }),
  );
  const promos = await settle(() => promoTick(db, promoPorts));
  // Live chat is retired, but the promise to delete what viewers wrote after 7 days is not.
  const chatDeleted = await settle(() => purgeOldChat(db));
  return Response.json({ uploads, promos, chatDeleted }, { headers: noStore });
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST);
