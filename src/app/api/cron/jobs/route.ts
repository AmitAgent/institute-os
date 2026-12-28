import { getDb } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { bearerMatches } from "@/jobs/auth";
import { jobHandlers } from "@/jobs/handlers";
import { runJobs } from "@/jobs/runner";
import { scheduleRetentionChecks } from "@/modules/education/insights";
import { raiseOverdueFollowUpTasks } from "@/modules/education/interventions";
import { queueWeeklyLearningNotes } from "@/modules/education/learning-notes";
import { purgeExpiredAttempts } from "@/modules/education/practice";
import { sweepPendingAutoDistributions } from "@/modules/examinations/distribution";
import { runAutomaticBilling } from "@/modules/finance/bills";
import { sendAllGatewayRefunds } from "@/modules/finance/online";
import { queueRemindersForApprovedInstitutes } from "@/modules/notifications/reminders";
import { recordHeartbeat } from "@/modules/operations/health";
import { scanSecurityAlerts } from "@/modules/identity-access/security-alerts";
import { getMaintenanceWhatsApp } from "@/integrations/whatsapp";
import { sendRechargeReminders } from "@/modules/maintenance/online";
import { eraseExpiredVisitors } from "@/modules/operations/gate";
import { scanAllInstitutes } from "@/modules/students/early-warning";
import { paymentGatewayFor } from "@/modules/service-accounts/providers";
import { acrossAllInstitutes } from "@/lib/db/across";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

/**
 * Runs one bounded batch of background jobs (Phase 25A.1, ADR-0032). Called by the host's cron with
 * `Authorization: Bearer <CRON_SECRET>`; anything else is 404 (no secret configured) or 401. Answers only counts.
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
  // This month's bills, only for institutes whose owner switched them on, on the day they chose (Phase 110).
  const feeBills = await runAutomaticBilling(getDb());
  // Fee reminders (Phase 26B) are queued only for institutes whose owner approved them and turned them on.
  const remindersQueued = await queueRemindersForApprovedInstitutes(getDb());
  // Automatic result notifications whose publish request ended before queuing them (Phase 40).
  const resultsQueued = await sweepPendingAutoDistributions(getDb());
  // Approved online refunds waiting for the payment gateway (Phase 49).
  const gatewayRefunds = await sendAllGatewayRefunds(
    getDb(),
    paymentGatewayFor,
  );
  // Practice attempts past each institute's retention rule (Phase 62); institutes with no rule keep everything.
  const attemptsErased = await purgeExpiredAttempts(getDb());
  // Retention checks that fall due days after a concept was taught (Phase 63); only where insights are on.
  const retentionChecksDue = await scheduleRetentionChecks(getDb());
  // Overdue intervention follow-ups become tasks (Phase 64); weekend learning notes join the outbox (Phase 64).
  const followUpTasks = await raiseOverdueFollowUpTasks(getDb());
  const learningNotes = await queueWeeklyLearningNotes(getDb());
  // Early-warning flags from registers and published marks, for a person to review (Phase 74).
  const earlyWarnings = await scanAllInstitutes(getDb());
  // Visitors' personal details past each institute's retention period are erased (Phase 77).
  const visitorsErased = await eraseExpiredVisitors(getDb());
  // Unusual activity for the owner: large exports, failed sign-ins, new device at night (Phase 56).
  const securityAlerts = await scanSecurityAlerts(getDb());
  // WhatsApp to the owner 7 days and 1 day before the recharge ends (Phase 57.1).
  const rechargeReminders = await sendRechargeReminders(
    getDb(),
    getMaintenanceWhatsApp(),
    getEnv().MAINTENANCE_REMINDER_TEMPLATE,
  );
  const summary = await runJobs(getDb(), jobHandlers(), {
    limit: 25,
    budgetMs: 20_000,
  });
  // Monitoring (Phase 58): `npm run ops:check` alerts when this stops arriving.
  await recordHeartbeat(getDb(), "cron.jobs", {
    feeBills: feeBills.bills,
    feeAccountsOpened: feeBills.accountsOpened,
    feeBillsFailed: feeBills.failed,
    remindersQueued,
    resultsQueued,
    attemptsErased,
    retentionChecksDue,
    followUpTasks,
    learningNotesQueued: learningNotes.queued,
    earlyWarnings,
    visitorsErased,
    securityAlerts,
    rechargeRemindersSent: rechargeReminders.sent,
  });
  return Response.json(
    {
      ...summary,
      feeBills,
      remindersQueued,
      resultsQueued,
      gatewayRefunds,
      attemptsErased,
      retentionChecksDue,
      followUpTasks,
      learningNotes,
      earlyWarnings,
      visitorsErased,
      securityAlerts,
      rechargeReminders,
    },
    { headers: noStore },
  );
}

/** Works across institutes (row-level security ADR-0085; one database per institute ADR-0086). */
export const POST = acrossAllInstitutes(handlePOST);
