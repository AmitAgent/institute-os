import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import {
  getRequestPerson,
  requirePermission,
} from "@/modules/identity-access/context";
import { RoleAssistant } from "@/components/assistant/role-assistant";
import { getDb } from "@/lib/db";
import { assistantReadiness, hasRoleAssistant } from "@/modules/assistant/role";
import {
  otherPortals,
  visibleNav,
} from "@/modules/identity-access/navigation-access";
import { requireTenant } from "@/modules/tenancy/current";
import { askStudentAssistantAction } from "./assistant-actions";

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const access = await requirePermission("portal.student.access");
  const tenant = await requireTenant();
  // Phase 91: off until the owner switches it on. Phase 99: and only while AI can answer.
  const assistant =
    (await hasRoleAssistant(getDb(), access, "student")) &&
    (await assistantReadiness(getDb(), access.tenantId)) === "ready" ? (
      <RoleAssistant audience="student" askAction={askStudentAssistantAction} />
    ) : null;
  return (
    <AppShell
      role="student"
      tenant={tenant}
      nav={visibleNav("student", access)}
      portals={otherPortals("student", access)}
      person={await getRequestPerson()}
      assistant={assistant}
    >
      {children}
    </AppShell>
  );
}
