import { PageHeader } from "@/components/ui/page-header";
import { ExamForm } from "@/components/exams/exam-forms";
import { getDb } from "@/lib/db";
import { prefillDate, prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import {
  examCategoryChoices,
  listExamSetupOptions,
  listGradeScales,
} from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";
import { createExamAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.exams;

export default async function NewExamPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const access = await requirePermission("exams.manage");
  const db = getDb();
  const [targets, scales] = await Promise.all([
    listExamSetupOptions(db, access),
    listGradeScales(db, access),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/exams", label: m.title }}
        title={m.newExam}
        description={m.newExamIntro}
      />
      <ExamForm
        action={createExamAction}
        categories={examCategoryChoices(m.categories, m.kinds)}
        scales={scales.map((s) => ({
          value: s.id,
          label: s.isDemo ? `${s.name} (${m.demo})` : s.name,
        }))}
        targets={targets}
        initial={{
          category: "",
          name: prefillText(query, "name", 120),
          gradeScaleId: scales[0]?.id ?? "",
          startsOn: prefillDate(query, "starts"),
          endsOn: "",
        }}
      />
    </div>
  );
}
