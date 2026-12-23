import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { meetingTalkingPoints } from "@/modules/education/interventions";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.interventions;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * Talking points for one parent–teacher meeting (Phase 64): from evidence, accepted next steps and interventions of
 * the classes the teacher may see. Staff only; never shown to the family. Each opening is audited.
 */
export default async function TalkingPointsPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const access = await requirePermission("interventions.manage");
  const { bookingId } = await params;
  const points = await meetingTalkingPoints(getDb(), access, bookingId);
  if (!points) notFound();
  const section = (title: string, items: string[]) =>
    items.length ? (
      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{title}</h2>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      </section>
    ) : null;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/meetings"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {messages.nav.meetings}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.talkingTitle.replace("{student}", points.studentName)}
        </h1>
        <p className="text-slate-700">
          {fill(m.talkingIntro, {
            date: formatDay(points.heldOn),
            day: points.dayTitle,
          })}
        </p>
      </div>
      {points.nothingVisible ? (
        <p className="text-slate-700">{m.talkingNone}</p>
      ) : (
        <>
          {section(
            m.strengths,
            points.strengths.map((s) => `${s.subject}: ${s.concept}`),
          )}
          {section(
            m.needsHelp,
            points.needsHelp.map(
              (n) =>
                `${n.subject}: ${n.concept} (${fill(m.needsHelpBasis, {
                  understood: n.basis.understood,
                  partly: n.basis.partly,
                  notYet: n.basis.not_yet,
                })})`,
            ),
          )}
          {section(
            m.steps,
            points.steps.map((s) => `${s.concept}: ${s.text}`),
          )}
          {section(
            m.tried,
            points.interventions.map(
              (i) =>
                `${fill(m.triedLine, {
                  concept: i.concept,
                  action: m.actions[i.action],
                  status: m.statuses[i.status],
                })}${i.outcome ? ` — ${i.outcome}` : ""}${i.followUp ? ` — ${i.followUp}` : ""}`,
            ),
          )}
          {section(
            m.observations,
            points.observations.map(
              (o) => `${formatDay(o.observedOn)}: ${o.note}`,
            ),
          )}
          {points.strengths.length +
            points.needsHelp.length +
            points.steps.length +
            points.interventions.length +
            points.observations.length ===
          0 ? (
            <p className="text-slate-700">{m.talkingNone}</p>
          ) : null}
        </>
      )}
    </div>
  );
}
