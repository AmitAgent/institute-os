import Link from "next/link";
import { notFound } from "next/navigation";
import { GuardianForm } from "@/components/students/guardian-form";
import {
  LinkStatusBadge,
  linkStatusKind,
} from "@/components/students/link-status";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { GuardianNotFoundError } from "@/modules/students/errors";
import { RELATIONSHIP_LABELS } from "@/modules/students/format";
import { getGuardian } from "@/modules/students/guardians";
import { listLinksForGuardian } from "@/modules/students/links";
import { updateGuardianAction } from "../actions";

const m = messages.students;

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default async function GuardianDetailPage({
  params,
}: {
  params: Promise<{ guardianId: string }>;
}) {
  const access = await requirePermission("guardians.read");
  const { guardianId } = await params;
  let guardian;
  try {
    guardian = await getGuardian(getDb(), access, guardianId);
  } catch (error) {
    if (error instanceof GuardianNotFoundError) notFound();
    throw error;
  }
  const canEdit = can(access, "guardians.manage") && hasAllBranches(access);
  const canSeeStudents = can(access, "students.read");
  const links = canSeeStudents
    ? await listLinksForGuardian(getDb(), access, guardian.id)
    : [];

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <Link
        href="/admin/guardians"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToGuardians}
      </Link>
      <h1 className="text-2xl font-semibold">{guardian.fullName}</h1>

      <section
        aria-labelledby="details-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="details-heading" className="text-lg font-semibold">
          {m.guardianDetailsHeading}
        </h2>
        {canEdit ? (
          <GuardianForm
            action={updateGuardianAction}
            guardianId={guardian.id}
            fullName={guardian.fullName}
            phone={guardian.phone}
          />
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-medium">{m.colName}</dt>
              <dd>{guardian.fullName}</dd>
              <dt className="font-medium">{m.colPhone}</dt>
              <dd>
                <a
                  href={telHref(guardian.phone)}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {guardian.phone}
                </a>
              </dd>
            </dl>
            <Alert variant="info">{m.guardianReadOnly}</Alert>
          </>
        )}
      </section>

      <section
        aria-labelledby="students-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="students-heading" className="text-lg font-semibold">
          {m.studentsOfGuardianHeading}
        </h2>
        {!canSeeStudents ? (
          <Alert variant="info">{m.studentsNeedPermission}</Alert>
        ) : (
          <Table
            caption={m.studentsOfGuardianHeading}
            headers={[m.colName, m.relationship, ""]}
            emptyTitle={m.noStudentsLinked}
            rows={links.map((link) => [
              <span key="n" className="font-medium">
                {link.studentName}
              </span>,
              <span key="r" className="flex flex-wrap items-center gap-2">
                {RELATIONSHIP_LABELS[link.relationshipType]}
                <LinkStatusBadge kind={linkStatusKind(link)} />
              </span>,
              <Link
                key="o"
                href={`/admin/students/${link.studentId}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {m.open}
                <span className="sr-only"> {link.studentName}</span>
              </Link>,
            ])}
          />
        )}
      </section>
    </div>
  );
}
