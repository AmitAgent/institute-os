import type { ReactNode } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { openSecurityAlertCount } from "@/modules/identity-access/security-alerts";
import { AssistantPanel } from "@/components/assistant/assistant-panel";
import { RoleAssistant } from "@/components/assistant/role-assistant";
import { AppShell } from "@/components/shared/app-shell";
import { redirect } from "next/navigation";
import {
  getRequestMaintenance,
  getRequestPerson,
  requireMember,
  requirePermission,
} from "@/modules/identity-access/context";
import { MaintenanceBanner } from "@/components/maintenance/maintenance-banner";
import { can } from "@/modules/identity-access/policy";
import { NO_ACCESS_PATH } from "@/modules/identity-access/routes";
import {
  otherPortals,
  visibleNav,
  workOf,
} from "@/modules/identity-access/navigation-access";
import {
  coversWhileBlocked,
  teachesWhileBlocked,
} from "@/modules/maintenance/gate";
import { requireTenant } from "@/modules/tenancy/current";
import { getDb } from "@/lib/db";
import {
  assistantReadiness,
  hasRoleAssistant,
  listMyRecentQuestions,
} from "@/modules/assistant";
import {
  askAssistantAction,
  askTeacherAssistantAction,
  pickAssistantAction,
  requestQuestionAction,
} from "./assistant/actions";
import { sendAbsenceAlertsAction } from "./attendance/actions";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Sign-in sends everyone to /admin. A parent or student (Phase 19A.1) goes to their own portal instead of
  // "no access"; anyone else without admin access still gets the usual denial below.
  const member = await requireMember({ nextPath: "/admin" });
  if (!can(member, "portal.admin.access")) {
    if (can(member, "portal.parent.access")) redirect("/parent");
    if (can(member, "portal.student.access")) redirect("/student");
  }
  const tenant = await requireTenant();
  // Phase 57.1: once the recharge and its grace have ended, only the maintenance page renders (each admin page and
  // action is refused by requirePermission and sent there). No assistant, no other menu items. Phase 113: someone who
  // teaches goes on teaching, and someone who only arranges cover has the leave pages; `member` then has only that part
  // of their permissions.
  const maintenance = await getRequestMaintenance();
  const blocked = maintenance?.state === "blocked";
  if (blocked && !teachesWhileBlocked(member.permissions)) {
    const covers = coversWhileBlocked(member.permissions);
    if (!can(member, "portal.admin.access")) redirect(NO_ACCESS_PATH);
    return (
      <AppShell
        role="admin"
        tenant={tenant}
        nav={visibleNav("admin", member).filter(
          (item) =>
            item.slug === "maintenance" || (covers && item.slug === "leave"),
        )}
        portals={otherPortals("admin", member)}
        person={await getRequestPerson()}
        assistant={null}
      >
        {covers ? (
          <MaintenanceBanner status={maintenance} isOwner={false} coverOnly />
        ) : null}
        {children}
      </AppShell>
    );
  }
  const access = await requirePermission("portal.admin.access");
  // Phase 99: without working AI there is no assistant to offer, so neither its button nor its menu item is shown.
  const ready =
    !blocked &&
    (await assistantReadiness(getDb(), access.tenantId)) === "ready";
  // Phase 52: “Ask Assistant” on every admin screen, for those who may use it.
  const assistant = !ready ? null : can(access, "assistant.use") ? (
    <AssistantPanel
      askAction={askAssistantAction}
      pickAction={pickAssistantAction}
      requestAction={requestQuestionAction}
      alertAction={
        can(access, "attendance.notify") ? sendAbsenceAlertsAction : null
      }
      taskAction={null}
      staff={[]}
      branches={[]}
      recent={await listMyRecentQuestions(getDb(), access)}
    />
  ) : // Phase 91: teachers get their own assistant, once the owner switches it on.
  (await hasRoleAssistant(getDb(), access, "teacher")) ? (
    <RoleAssistant audience="teacher" askAction={askTeacherAssistantAction} />
  ) : null;
  // Phase 56: the owner sees how many unusual-activity alerts are waiting.
  const securityCount = await openSecurityAlertCount(getDb(), access);
  return (
    <AppShell
      role="admin"
      tenant={tenant}
      nav={visibleNav("admin", access).filter(
        (item) => ready || item.slug !== "assistant",
      )}
      portals={otherPortals("admin", access)}
      person={await getRequestPerson()}
      search={can(access, "students.read")}
      work={workOf(access)}
      assistant={assistant}
    >
      {maintenance ? (
        <MaintenanceBanner
          status={maintenance}
          isOwner={can(access, "maintenance.view")}
        />
      ) : null}
      {securityCount > 0 ? (
        <Alert variant="warning">
          {fill(messages.securityAlerts.banner, { count: securityCount })}{" "}
          <Link href="/admin/security-alerts" className="underline">
            {messages.securityAlerts.bannerLink}
          </Link>
        </Alert>
      ) : null}
      {children}
    </AppShell>
  );
}
