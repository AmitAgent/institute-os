import { PageHeader } from "@/components/ui/page-header";
import { StudentForm } from "@/components/students/student-form";
import { Alert } from "@/components/ui/alert";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { hasAllBranches } from "@/modules/identity-access/policy";
import { createStudentAction } from "../actions";

const m = messages.students;

export default async function NewStudentPage() {
  const access = await requirePermission("students.manage");
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/students", label: m.backToStudents }}
        title={m.newStudentTitle}
        description={m.newStudentIntro}
      />
      {hasAllBranches(access) ? (
        <StudentForm action={createStudentAction} />
      ) : (
        <Alert variant="info">{m.limitedNote}</Alert>
      )}
    </div>
  );
}
