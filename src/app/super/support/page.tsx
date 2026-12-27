import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { FieldsForm, type Field } from "@/components/super/fields";
import { SuperHeader } from "@/app/super/_components/super-header";
import { PROVIDER_SUPPORT_STATUSES } from "@/lib/db/schema";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { providerToday } from "@/modules/super-admin/input";
import { listInstitutes } from "@/modules/super-admin/institutes";
import { requireProvider } from "@/modules/super-admin/session";
import {
  listSupport,
  listWebsiteRequests,
} from "@/modules/super-admin/support";
import {
  addSupportAction,
  answerRequestAction,
  saveSupportAction,
} from "./actions";

const m = messages.superAdmin;
const s = m.support;

export default async function SupportPage() {
  const provider = await requireProvider();
  const [requests, institutes, asked] = await Promise.all([
    listSupport(),
    listInstitutes(),
    listWebsiteRequests(),
  ]);
  const progress = (r?: (typeof requests)[number]): Field[] => [
    {
      name: "technical",
      label: s.technical,
      type: "checkbox",
      saved: r?.technical ? "yes" : "",
    },
    {
      name: "status",
      label: s.status,
      type: "select",
      saved: r?.status ?? "open",
      options: PROVIDER_SUPPORT_STATUSES.map((v) => ({
        value: v,
        label: s.statuses[v],
      })),
    },
    {
      name: "minutes",
      label: s.minutes,
      type: "number",
      min: 0,
      required: true,
      saved: String(r?.minutesSpent ?? 0),
    },
    {
      name: "km",
      label: s.km,
      type: "number",
      min: 0,
      required: true,
      saved: String(r?.travelKm ?? 0),
    },
  ];
  return (
    <>
      <SuperHeader email={provider.email} />
      <main className="flex flex-col gap-6">
        <PageHeader title={s.title} description={s.intro} />
        {requests.length ? (
          <ul className="flex flex-col gap-4">
            {requests.map((r) => (
              <li
                key={r.id}
                className="flex flex-col gap-2 rounded-control border border-line p-4 bg-surface"
              >
                <p className="font-semibold">
                  {r.instituteSlug} · {formatDay(r.openedOn)} ·{" "}
                  {s.statuses[r.status]}
                  {r.technical ? ` · ${s.technicalShort}` : ""}
                </p>
                <p className="break-words whitespace-pre-line">{r.problem}</p>
                <p className="text-sm text-ink-muted">
                  {r.helperName ? `${r.helperName} · ` : ""}
                  {r.minutesSpent} min · {r.travelKm} km
                </p>
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
                    {s.update}
                  </summary>
                  <div className="max-w-xl">
                    <FieldsForm
                      action={saveSupportAction}
                      hidden={{ id: r.id }}
                      fields={progress(r)}
                      submitLabel={m.save}
                      pendingLabel={m.saving}
                    />
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : (
          <p>{s.noRequests}</p>
        )}
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{s.requests}</h2>
          <p className="text-ink-muted">{s.requestsIntro}</p>
          {asked.length ? (
            <ul className="flex flex-col gap-4">
              {asked.map((r) => (
                <li
                  key={r.id}
                  className="flex max-w-3xl flex-col gap-2 rounded-control border border-line p-4 bg-surface"
                >
                  <p className="font-semibold">
                    {r.institute} ·{" "}
                    {formatDay(r.createdAt.toISOString().slice(0, 10))} ·{" "}
                    {s.requestStatus[r.status]}
                  </p>
                  <h3 className="font-semibold break-words">{r.subject}</h3>
                  <p className="break-words whitespace-pre-line">{r.body}</p>
                  <Link
                    href={`/super/institutes/${r.institute}`}
                    className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
                  >
                    {s.openInstitute}
                  </Link>
                  <FieldsForm
                    action={answerRequestAction}
                    hidden={{ slug: r.institute, id: r.id }}
                    fields={[
                      {
                        name: "response",
                        label: s.answer,
                        hint: s.answerHint,
                        type: "textarea",
                        maxLength: 2000,
                        required: true,
                      },
                    ]}
                    submitLabel={s.sendAnswer}
                    pendingLabel={s.sending}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p>{s.noWebsiteRequests}</p>
          )}
        </section>
        <section className="flex max-w-xl flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{s.add}</h2>
          <FieldsForm
            action={addSupportAction}
            fields={[
              {
                name: "slug",
                label: s.institute,
                type: "select",
                required: true,
                options: [
                  { value: "", label: m.choose },
                  ...institutes.map((i) => ({
                    value: i.slug,
                    label: i.reachable ? i.name : i.slug,
                  })),
                ],
              },
              {
                name: "openedOn",
                label: s.openedOn,
                type: "date",
                required: true,
                saved: providerToday(),
              },
              {
                name: "problem",
                label: s.problem,
                type: "textarea",
                maxLength: 1000,
                required: true,
              },
              ...progress(),
            ]}
            submitLabel={s.add}
            pendingLabel={m.saving}
          />
        </section>
      </main>
    </>
  );
}
