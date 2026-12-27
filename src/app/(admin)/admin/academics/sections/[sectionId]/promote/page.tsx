import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { PromotionForm } from "@/components/academics/promotion-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  getPromotionOptions,
  listSectionRoster,
} from "@/modules/academics-school";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { institutionToday } from "@/modules/staff";
import { promoteSectionAction } from "./actions";

const m = messages.academics.promotion;

/** Promote a section's students to the next class (ADR-0088). */
export default async function PromoteSectionPage({
  params,
}: {
  params: Promise<{ sectionId: string }>;
}) {
  const access = await requirePermission("enrollments.manage");
  if (!can(access, "academics.read") || !can(access, "students.read"))
    notFound();
  const { sectionId } = await params;
  const db = getDb();
  const options = await getPromotionOptions(db, access, sectionId);
  if (!options) notFound();
  const { source, sourceYear, nextClassNames, targets } = options;
  const [roster, today] = await Promise.all([
    listSectionRoster(db, access, source.id),
    institutionToday(db, access.tenantId),
  ]);
  const years = [...new Set(targets.map((t) => t.academicYearName))];
  const early = sourceYear.endsOn >= today;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: `/admin/academics/sections/${source.id}`,
          label: m.backToSection,
        }}
        title={
          <>
            {m.title}: {source.className} · {source.name}
          </>
        }
        description={
          <div className="flex flex-col gap-1">
            <p>
              <>
                {source.academicYearName} · {source.programName} ·{" "}
                {source.branchName}
              </>
            </p>
            {nextClassNames.length ? (
              <p>
                {m.nextClass}: {nextClassNames.join(", ")}
              </p>
            ) : null}
          </div>
        }
      />
      {nextClassNames.length === 0 ? (
        <Alert variant="info" title={m.noNextClass}>
          {m.noNextClassText}
        </Alert>
      ) : targets.length === 0 ? (
        <Alert variant="info">{m.noTargets}</Alert>
      ) : (
        <>
          {roster.length === 0 ? (
            <p className="text-ink-muted">{m.nobody}</p>
          ) : null}
          <PromotionForm
            action={promoteSectionAction}
            sectionId={source.id}
            targets={years.map((year) => ({
              year,
              sections: targets
                .filter((t) => t.academicYearName === year)
                .map((t) => ({
                  value: t.id,
                  label: `${t.className} · ${t.name} (${year})`,
                })),
            }))}
            students={roster.map((s) => ({
              enrollmentId: s.enrollmentId,
              name: s.fullName,
              detail: s.admissionNumber,
            }))}
            warning={
              early
                ? `${m.early
                    .replace("{year}", sourceYear.name)
                    .replace("{date}", sourceYear.endsOn)} ${m.warning}`
                : m.warning
            }
          />
        </>
      )}
    </div>
  );
}
