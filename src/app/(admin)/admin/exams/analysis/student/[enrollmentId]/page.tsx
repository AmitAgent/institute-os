import { DataTable } from "@/components/ui/table";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getStudentTrend } from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.analysis;

/** One student's published results across tests, with the class average for each (Phase 41). */
export default async function StudentTrendPage({
  params,
}: {
  params: Promise<{ enrollmentId: string }>;
}) {
  const access = await requirePermission("exams.read");
  const { enrollmentId } = await params;
  const trend = await getStudentTrend(getDb(), access, enrollmentId);
  if (!trend) notFound();
  const max = 100;
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/exams/analysis", label: m.title }}
        title={m.trendFor.replace("{name}", trend.studentName)}
        description={m.intro}
      />
      {trend.points.length === 0 ? (
        <EmptyState title={m.noTrend} body="" />
      ) : (
        <DataTable
          caption={m.trend}
          headers={[
            messages.reportCards.examinations,
            messages.reportCards.percentage,
            messages.reportCards.grade,
            m.groupAverage,
            m.trend,
          ]}
          rows={trend.points.map((p) => [
            p.examName,
            p.percent ?? messages.reportCards.missing,
            p.grade ?? "—",
            p.groupAveragePercent ?? "—",
            p.percent !== null ? (
              <div className="w-40">
                <div
                  aria-hidden="true"
                  className="h-3 rounded-control bg-brand"
                  style={{
                    width: `${Math.min(max, Number(p.percent))}%`,
                  }}
                />
              </div>
            ) : null,
          ])}
        />
      )}
    </div>
  );
}
