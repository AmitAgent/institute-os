import Link from "next/link";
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
      <Link
        href="/admin/students"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToStudents}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.newStudentTitle}</h1>
        <p className="text-slate-700">{m.newStudentIntro}</p>
      </div>
      {hasAllBranches(access) ? (
        <StudentForm action={createStudentAction} />
      ) : (
        <Alert variant="info">{m.limitedNote}</Alert>
      )}
    </div>
  );
}
