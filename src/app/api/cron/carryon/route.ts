import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { bearerMatches } from "@/jobs/auth";
import {
  autopilotTick,
  pollChatSessions,
  refreshWaitingTranscripts,
  refreshProcessingUploads,
  refreshUpcomingBroadcasts,
} from "@/modules/ai-carryon";
import { acrossAllInstitutes } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

/**
 * CarryON's background work (Phases 32 onwards, ADR-0039): one bounded pass, called by the host's cron (every minute
 * is fine) with `Authorization: Bearer <CRON_SECRET>`. 404 without a secret, 401 with a wrong one. Answers counts only.
 * Each part is bounded and a failure in one does not stop the others.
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
  const broadcasts = await settle(() =>
    refreshUpcomingBroadcasts(db, { limit: 10 }),
  );
  const chat = await settle(() => pollChatSessions(db, { limit: 5 }));
  const transcripts = await settle(() =>
    refreshWaitingTranscripts(db, { limit: 5 }),
  );
  const autopilot = await settle(() => autopilotTick(db));
  return Response.json(
    { uploads, broadcasts, chat, transcripts, autopilot },
    { headers: noStore },
  );
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST);
