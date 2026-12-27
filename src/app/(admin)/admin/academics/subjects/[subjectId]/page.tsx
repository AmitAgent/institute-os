import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { ArchiveForm, NameForm } from "@/components/academics/forms";
import { StatusBadge } from "@/components/organisation/badges";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getSubject } from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  archiveSubjectAction,
  restoreSubjectAction,
  updateSubjectAction,
} from "../../actions";

const m = messages.academics;

export default async function SubjectPage({
  params,
}: {
  params: Promise<{ subjectId: string }>;
}) {
  const access = await requirePermission("academics.read");
  const { subjectId } = await params;
  const subject = await getSubject(getDb(), access, subjectId);
  if (!subject) notFound();
  const archived = subject.archivedAt !== null;
  const canManage = can(access, "academics.manage");

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/academics/subjects", label: m.backToSubjects }}
        title={subject.name}
        badge={<StatusBadge archived={archived} />}
        description={
          <>
            {subject.programName} · {subject.branchName}
          </>
        }
      />
      {archived ? <Alert variant="warning">{m.archivedBanner}</Alert> : null}
      {!canManage ? <Alert variant="info">{m.readOnlyNote}</Alert> : null}
      {canManage && !archived ? (
        <div className="max-w-2xl">
          <NameForm
            action={updateSubjectAction}
            hidden={{ subjectId: subject.id }}
            nameLabel={m.subjectName}
            submitLabel={m.saveSubject}
            current={{ name: subject.name, sortOrder: subject.sortOrder }}
          />
        </div>
      ) : null}
      {canManage ? (
        <section
          aria-labelledby="status"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="status" className="text-lg font-semibold">
            {m.status}
          </h2>
          {archived ? null : (
            <p className="text-sm text-ink-muted">{m.archiveNote}</p>
          )}
          <ArchiveForm
            archived={archived}
            archiveAction={archiveSubjectAction}
            restoreAction={restoreSubjectAction}
            idName="subjectId"
            id={subject.id}
          />
        </section>
      ) : null}
    </div>
  );
}
