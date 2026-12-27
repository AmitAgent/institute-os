import { ButtonLink } from "@/components/ui/button";
import { RowLinks } from "@/components/portal/row-links";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildren } from "@/modules/parent-portal";
import { RELATIONSHIP_LABELS } from "@/modules/students/format";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** The parent's home: their children, worked out from verified links on every request (Phase 19A.2). */
export default async function ParentHome() {
  const access = await requirePermission("portal.parent.access");
  const children = await listMyChildren(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={
          <ButtonLink href="/parent/preferences" variant="secondary">
            {m.preferencesLink}
          </ButtonLink>
        }
      />
      {children.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <RowLinks
          items={children.map((child) => ({
            href: `/parent/children/${child.studentId}`,
            title: child.fullName,
            note: `${m.relationship} ${RELATIONSHIP_LABELS[child.relationshipType].toLowerCase()}`,
          }))}
        />
      )}
    </div>
  );
}
