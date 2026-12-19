import Link from "next/link";
import {
  BandTypesForm,
  GroupBandForm,
  NewBandForm,
} from "@/components/education/activity-forms";
import { ButtonForm } from "@/components/education/lesson-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listAgeBands, listGroupBands } from "@/modules/education/activities";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import {
  createBandAction,
  setBandTypesAction,
  setGroupBandAction,
  suggestBandsAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.activities;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/** Age bands, the question types each allows, and the band of each class and batch (Phase 61). `activities.configure`. */
export default async function BandsPage() {
  const access = await requirePermission("activities.configure");
  const db = getDb();
  const [on, bands, groups] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.activities"),
    listAgeBands(db, access.tenantId),
    listGroupBands(db, access),
  ]);
  const bandOptions = bands.map((b) => ({ value: b.id, label: b.name }));
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/activities"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.bandsTitle}</h1>
        <p className="text-slate-700">{m.bandsIntro}</p>
      </div>
      {!on ? <Alert variant="info">{m.off}</Alert> : null}
      {bands.length === 0 ? (
        <>
          <p className="text-slate-700">{m.bandsNone}</p>
          {on ? (
            <ButtonForm
              action={suggestBandsAction}
              label={m.suggested}
              pending={m.suggesting}
              variant="primary"
              values={{}}
            />
          ) : null}
        </>
      ) : (
        <ul className="flex flex-col gap-3">
          {bands.map((b) => (
            <li
              key={b.id}
              className="flex flex-col gap-1 rounded-md border border-slate-300 p-3"
            >
              <span className="font-medium">
                {b.name} · {fill(m.ages, { min: b.minAge, max: b.maxAge })}
              </span>
              {on ? (
                <BandTypesForm
                  action={setBandTypesAction}
                  bandId={b.id}
                  types={b.questionTypes}
                />
              ) : (
                <span className="text-sm">
                  {b.questionTypes.map((t) => m.questionTypes[t]).join(", ")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {on ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 underline">
            {m.newBand}
          </summary>
          <NewBandForm action={createBandAction} />
        </details>
      ) : null}
      <section aria-labelledby="groups" className="flex flex-col gap-2">
        <h2 id="groups" className="text-lg font-semibold">
          {m.groupBands}
        </h2>
        {groups.length === 0 ? (
          <p className="text-slate-700">{m.groupBandsNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((g) => (
              <li key={g.groupKey}>
                {on && bandOptions.length ? (
                  <GroupBandForm
                    action={setGroupBandAction}
                    groupKey={g.groupKey}
                    label={g.label}
                    bandId={g.bandId}
                    bands={bandOptions}
                  />
                ) : (
                  <span>
                    {g.label}:{" "}
                    {bands.find((b) => b.id === g.bandId)?.name ?? m.noBand}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
