import { StudentImport } from "@/components/students/student-import";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  canImportStudents,
  listImportGroups,
  MAX_IMPORT_ROWS,
} from "@/modules/student-import";
import { canVerifyGuardians } from "@/modules/students/verify-queue";
import { studentImportAction } from "./actions";

const m = messages.studentImport;
const template = "/admin/students/import/template";

/** Importing a whole student list from Excel or CSV (Phase 104, ADR-0104). */
export default async function StudentImportPage() {
  const access = await requirePermission("students.manage");
  const allowed = canImportStudents(access);
  const groups = allowed ? await listImportGroups(getDb(), access) : null;
  return (
    <div className="flex max-w-4xl flex-col gap-stack">
      <PageHeader
        back={{
          href: "/admin/students",
          label: messages.students.backToStudents,
        }}
        title={m.title}
        description={m.intro}
      />
      {!groups ? (
        <Alert variant="info">{m.notAllowed}</Alert>
      ) : groups.labels.length === 0 ? (
        <Alert variant="warning">{m.noGroups}</Alert>
      ) : (
        <>
          <Card title={m.stepTemplate}>
            <p>{m.templateText}</p>
            <p className="text-sm text-ink-muted">
              {m.limits.replace(
                "{max}",
                MAX_IMPORT_ROWS.toLocaleString("en-IN"),
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              {/* A download, not a page: prefetching would make the file for nothing. */}
              <ButtonLink variant="secondary" prefetch={false} href={template}>
                {m.downloadXlsx}
              </ButtonLink>
              <ButtonLink
                variant="ghost"
                prefetch={false}
                href={`${template}?format=csv`}
              >
                {m.downloadCsv}
              </ButtonLink>
            </div>
            <details>
              <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                {m.groupsHeading}
              </summary>
              <p className="text-sm text-ink-muted">
                {groups.yearName
                  ? m.groupsYear.replace("{year}", groups.yearName)
                  : m.groupsIntro}
              </p>
              <ul className="mt-2 grid list-disc gap-x-6 pl-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
                {groups.labels.map((label) => (
                  <li key={label}>{label}</li>
                ))}
              </ul>
            </details>
          </Card>
          <StudentImport
            action={studentImportAction}
            canVerify={canVerifyGuardians(access)}
          />
        </>
      )}
    </div>
  );
}
