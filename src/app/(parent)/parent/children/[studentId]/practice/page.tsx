import { notFound } from "next/navigation";
import {
  PracticeList,
  PracticeNotice,
} from "@/components/education/practice-view";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { asNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChildPractice } from "@/modules/parent-portal";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import { startPracticeAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.practice;

/** Practice for a child, with a parent helping (Phase 62): young students use a parent's login. */
export default async function ChildPracticePage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const [list, tenant, query] = await Promise.all([
    getMyChildPractice(getDb(), access, studentId),
    requireTenant(),
    searchParams,
  ]);
  if (!list) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: `/parent/children/${studentId}`, label: list.fullName }}
        title={m.childTitle.replace("{name}", list.fullName)}
        description={m.childIntro.replace("{name}", list.fullName)}
      />
      <PracticeNotice code={asNotice(query.notice)} />
      {!list.enabled ? (
        <Alert variant="info">{m.off}</Alert>
      ) : list.items.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <PracticeList
          items={list.items}
          action={startPracticeAction}
          extra={{ studentId }}
          basePath={`/parent/children/${studentId}/practice`}
          zone={tenant.settings.timezone}
          formatDate={formatDate}
        />
      )}
    </div>
  );
}
