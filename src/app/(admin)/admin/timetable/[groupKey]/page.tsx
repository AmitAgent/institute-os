import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonForm } from "@/components/exams/exam-forms";
import { SlotList } from "@/components/timetable/slot-list";
import { SlotForm } from "@/components/timetable/timetable-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  getGroupTimetable,
  listBranchTimetableSetup,
  listSlotChoices,
  parseTimetableGroupKey,
} from "@/modules/timetable";
import {
  addSlotAction,
  copyBatchAction,
  publishGroupAction,
  removeSlotAction,
  retireSlotAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.timetablePlan;

/**
 * One class's or batch's timetable (Phase 24A.2). Planners see drafts, every clash in words, and publish only when
 * there are none; teachers of the group see the published slots. Anyone else gets 404.
 */
export default async function GroupTimetablePage({
  params,
  searchParams,
}: {
  params: Promise<{ groupKey: string }>;
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const start = prefillText(query, "start", 5);
  const access = await requirePermission("timetable.read");
  const key = decodeURIComponent((await params).groupKey);
  const group = parseTimetableGroupKey(key);
  if (!group) notFound();
  const db = getDb();
  const view = await getGroupTimetable(db, access, group);
  if (!view) notFound();
  const [setup, choices] = view.canPlan
    ? await Promise.all([
        listBranchTimetableSetup(db, access, view.branchId),
        listSlotChoices(db, access, group),
      ])
    : [null, null];
  const drafts = view.slots.filter((s) => s.status === "draft");
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/timetable"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {view.groupLabel}
      </h1>
      {!view.canPlan ? <Alert variant="info">{m.readOnly}</Alert> : null}
      {view.slots.length === 0 ? (
        <p className="text-slate-700">{m.noSlots}</p>
      ) : (
        <SlotList
          slots={view.slots}
          actions={
            view.canPlan
              ? (s) =>
                  s.status === "draft" ? (
                    <ButtonForm
                      action={removeSlotAction}
                      hidden={{ slotId: s.id }}
                      label={m.removeSlot}
                      pendingLabel={m.removingSlot}
                    />
                  ) : (
                    <ButtonForm
                      action={retireSlotAction}
                      hidden={{ slotId: s.id }}
                      label={m.retireSlot}
                      pendingLabel={m.retiringSlot}
                      variant="danger"
                    />
                  )
              : undefined
          }
        />
      )}
      {view.canPlan ? (
        <>
          <section className="flex flex-col gap-3" aria-live="polite">
            {drafts.length === 0 ? (
              <p className="text-slate-700">{m.noDrafts}</p>
            ) : view.clashes.length > 0 ? (
              <Alert variant="error" title={m.clashesTitle}>
                <ul className="list-disc pl-5">
                  {view.clashes.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </Alert>
            ) : (
              <Alert variant="success">{m.noClashes}</Alert>
            )}
            {drafts.length > 0 ? (
              <ButtonForm
                action={publishGroupAction}
                hidden={{ group: view.groupKey }}
                label={m.publish}
                pendingLabel={m.publishing}
                variant="primary"
              />
            ) : null}
            {"batchId" in group ? (
              <ButtonForm
                action={copyBatchAction}
                hidden={{ group: view.groupKey }}
                label={m.copyBatch}
                pendingLabel={m.copying}
              />
            ) : null}
          </section>
          <section className="flex max-w-xl flex-col gap-3">
            <h2 className="text-xl font-semibold">{m.addSlot}</h2>
            <SlotForm
              action={addSlotAction}
              group={view.groupKey}
              periods={setup!.periods.map((p) => ({
                value: p.value,
                label: `${p.label} (${p.startsAt}–${p.endsAt})`,
              }))}
              subjects={choices!.subjects}
              teachers={choices!.teachers}
              rooms={setup!.rooms}
              initial={{
                weekday: prefillText(query, "weekday", 1),
                startsAt: /^\d{2}:\d{2}$/.test(start) ? start : "",
                subject: prefillText(query, "subject", 80),
              }}
            />
          </section>
        </>
      ) : null}
    </div>
  );
}
