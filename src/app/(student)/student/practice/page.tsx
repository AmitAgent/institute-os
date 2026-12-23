import {
  PracticeList,
  PracticeNotice,
} from "@/components/education/practice-view";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { asNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { myInterests, myPractice, mySupport } from "@/modules/student-portal";
import { InterestsPanel } from "@/components/education/experience-parts";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  addInterestAction,
  deleteInterestAction,
  startPracticeAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.practice;

/** Practice questions for the student's own classes and batches (Phase 62). */
export default async function StudentPracticePage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string }>;
}) {
  const access = await requirePermission("portal.student.access");
  const [list, tenant, query, support] = await Promise.all([
    myPractice(getDb(), access),
    requireTenant(),
    searchParams,
    mySupport(getDb(), access),
  ]);
  const interests = await myInterests(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      <PracticeNotice code={asNotice(query.notice)} />
      {support.length ? (
        <section aria-labelledby="next" className="flex flex-col gap-2">
          <h2 id="next" className="text-xl font-semibold">
            {messages.supportPaths.studentTitle}
          </h2>
          <ul className="flex flex-col gap-2">
            {support.map((s) => (
              <li key={`${s.activityId}-${s.conceptTitle}`}>
                <p className="flex min-h-11 items-center">
                  {s.conceptTitle}: {s.activityTitle}
                  {s.direction === "challenge"
                    ? ` (${messages.supportPaths.studentChallenge})`
                    : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {list === null ? (
        <Alert variant="info">{m.notLinked}</Alert>
      ) : !list.enabled ? (
        <Alert variant="info">{m.off}</Alert>
      ) : list.items.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <PracticeList
          items={list.items}
          action={startPracticeAction}
          basePath="/student/practice"
          zone={tenant.settings.timezone}
          formatDate={formatDate}
        />
      )}
      <p className="text-sm text-slate-700">{m.paperNote}</p>
      {interests ? (
        <InterestsPanel
          interests={interests.interests}
          intro={messages.experience.interests.intro}
          prompt={interests.prompt}
          add={addInterestAction}
          remove={deleteInterestAction}
        />
      ) : null}
    </div>
  );
}
