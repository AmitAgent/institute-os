import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { bearerMatches } from "@/jobs/auth";
import { checkSystemHealth } from "@/modules/operations/health";
import { acrossAllInstitutes } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

/**
 * Uptime check (Phase 58, ADR-0063). Anonymous: `{"status":"ok"}` when the app answers, without touching the
 * database, so an uptime monitor can call it every minute. With `Authorization: Bearer <CRON_SECRET>`: also the
 * database, the background heartbeats and the queue, as counts; 503 when any alert is raised.
 */
async function handleGET(request: Request) {
  const header = request.headers.get("authorization");
  const secret = getEnv().CRON_SECRET;
  if (!secret || !bearerMatches(header, secret))
    return Response.json(
      { error: "unauthorized" },
      { status: 401, headers: noStore },
    );
  try {
    await getDb().execute(sql`select 1`);
  } catch {
    return Response.json(
      { status: "down", alerts: [{ code: "database_unreachable" }] },
      { status: 503, headers: noStore },
    );
  }
  const health = await checkSystemHealth(getDb());
  return Response.json(
    {
      status: health.alerts.length ? "alert" : "ok",
      heartbeats: health.heartbeats.map((h) => ({
        key: h.key,
        minutesAgo: h.minutesAgo,
      })),
      queue: health.queue,
      alerts: health.alerts.map((a) => ({ code: a.code, count: a.count })),
    },
    { status: health.alerts.length ? 503 : 200, headers: noStore },
  );
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
const checkAll = acrossAllInstitutes(handleGET);

export async function GET(request: Request) {
  // Answered here, before any institute is looked up: the anonymous answer must never name them.
  if (!request.headers.get("authorization"))
    return Response.json({ status: "ok" }, { headers: noStore });
  return checkAll(request);
}
