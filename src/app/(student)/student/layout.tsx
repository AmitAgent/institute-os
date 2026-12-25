import type { ReactNode } from "react";
import { AppShell } from "@/components/shared/app-shell";
import { RoleAssistant } from "@/components/assistant/role-assistant";
import { getDb } from "@/lib/db";
import { hasRoleAssistant } from "@/modules/assistant/role";
import { requirePermission } from "@/modules/identity-access/context";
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
  // Phase 91: off until the owner switches it on.
  const assistant = (await hasRoleAssistant(getDb(), access, "student")) ? (
    <RoleAssistant audience="student" askAction={askStudentAssistantAction} />
  ) : null;
  return (
    <AppShell
      role="student"
      tenant={tenant}
      nav={visibleNav("student", access)}
      portals={otherPortals("student", access)}
      assistant={assistant}
    >
      {children}
    </AppShell>
  );
}
