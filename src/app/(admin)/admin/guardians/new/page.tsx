import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { GuardianForm } from "@/components/students/guardian-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  AccessDeniedError,
  hasAllBranches,
} from "@/modules/identity-access/policy";
import { StudentNotFoundError } from "@/modules/students/errors";
import { NEW_LINK_DEFAULTS, linkOptions } from "@/modules/students/format";
import { getStudent } from "@/modules/students/students";
import { createGuardianAction } from "../actions";

const m = messages.students;

export default async function NewGuardianPage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string }>;
}) {
  const access = await requirePermission("guardians.manage");
  const { student: studentParam } = await searchParams;
  let student: { id: string; fullName: string } | null = null;
  if (typeof studentParam === "string" && studentParam !== "") {
    try {
      student = await getStudent(getDb(), access, studentParam);
    } catch (error) {
      // Not found, another institute's, or not allowed to see students: the page behaves as if it does not exist.
      if (
        error instanceof StudentNotFoundError ||
        error instanceof AccessDeniedError
      ) {
        notFound();
      }
      throw error;
    }
  }

  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{
          href: student ? `/admin/students/${student.id}` : "/admin/guardians",
          label: student ? student.fullName : m.backToGuardians,
        }}
        title={student ? m.newGuardianTitleFor : m.newGuardianTitle}
        description={m.newGuardianIntro}
      />
      {hasAllBranches(access) ? (
        <GuardianForm
          action={createGuardianAction}
          {...(student
            ? {
                studentId: student.id,
                linkOptions,
                linkDefaults: NEW_LINK_DEFAULTS,
              }
            : {})}
        />
      ) : (
        <Alert variant="info">{m.limitedNote}</Alert>
      )}
    </div>
  );
}
