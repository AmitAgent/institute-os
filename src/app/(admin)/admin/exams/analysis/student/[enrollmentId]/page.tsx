import Link from "next/link";
import { notFound } from "next/navigation";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getStudentTrend } from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.analysis;
const cell = "border-b border-slate-200 px-2 py-2 text-right tabular-nums";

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
      <Link
        href="/admin/exams/analysis"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {m.trendFor.replace("{name}", trend.studentName)}
      </h1>
      <p className="text-slate-700">{m.intro}</p>
      {trend.points.length === 0 ? (
        <EmptyState title={m.noTrend} body="" />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr>
                <th className="border-b border-slate-300 px-2 py-2 text-left">
                  {messages.reportCards.examinations}
                </th>
                <th className={cell}>{messages.reportCards.percentage}</th>
                <th className={cell}>{messages.reportCards.grade}</th>
                <th className={cell}>{m.groupAverage}</th>
                <th className="border-b border-slate-300 px-2 py-2">
                  <span className="sr-only">{m.trend}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {trend.points.map((p) => (
                <tr key={p.examinationId}>
                  <th
                    scope="row"
                    className="border-b border-slate-200 px-2 py-2 text-left font-normal"
                  >
                    {p.examName}
                  </th>
                  <td className={cell}>
                    {p.percent ?? messages.reportCards.missing}
                  </td>
                  <td className={cell}>{p.grade ?? "—"}</td>
                  <td className={cell}>{p.groupAveragePercent ?? "—"}</td>
                  <td className="w-40 border-b border-slate-200 px-2 py-2">
                    {p.percent !== null ? (
                      <div
                        aria-hidden="true"
                        className="h-3 rounded bg-indigo-600"
                        style={{
                          width: `${Math.min(max, Number(p.percent))}%`,
                        }}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
