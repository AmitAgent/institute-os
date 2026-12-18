import type { ReactNode } from "react";
import { AssistantPanel } from "@/components/assistant/assistant-panel";
import { AppShell } from "@/components/shared/app-shell";
import { redirect } from "next/navigation";
import {
  getRequestMaintenance,
  requireMember,
  requirePermission,
} from "@/modules/identity-access/context";
import { MaintenanceBanner } from "@/components/maintenance/maintenance-banner";
import { can } from "@/modules/identity-access/policy";
import { NO_ACCESS_PATH } from "@/modules/identity-access/routes";
import {
  otherPortals,
  visibleNav,
} from "@/modules/identity-access/navigation-access";
import { requireTenant } from "@/modules/tenancy/current";
import { getDb } from "@/lib/db";
import { listMyRecentQuestions } from "@/modules/assistant";
import {
  askAssistantAction,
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
  // action is refused by requirePermission and sent there). No assistant, no other menu items.
  const maintenance = await getRequestMaintenance();
  if (maintenance?.state === "blocked") {
    if (!can(member, "portal.admin.access")) redirect(NO_ACCESS_PATH);
    return (
      <AppShell
        role="admin"
        tenant={tenant}
        nav={visibleNav("admin", member).filter(
          (item) => item.slug === "maintenance",
        )}
        portals={otherPortals("admin", member)}
        assistant={null}
      >
        {children}
      </AppShell>
    );
  }
  const access = await requirePermission("portal.admin.access");
  // Phase 52: “Ask Assistant” on every admin screen, for those who may use it.
  const assistant = can(access, "assistant.use") ? (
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
  ) : null;
  return (
    <AppShell
      role="admin"
      tenant={tenant}
      nav={visibleNav("admin", access)}
      portals={otherPortals("admin", access)}
      assistant={assistant}
    >
      {maintenance ? (
        <MaintenanceBanner
          status={maintenance}
          isOwner={can(access, "maintenance.view")}
        />
      ) : null}
      {children}
    </AppShell>
  );
}
