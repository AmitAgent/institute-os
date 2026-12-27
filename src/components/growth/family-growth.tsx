import { cn } from "@/lib/cn";
import { cardClass } from "@/components/ui/card";
import { dayLabel } from "@/components/continuity/history-list";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type { SnapshotView } from "@/modules/growth-profile";

const m = messages.growthProfile;

/**
 * Confirmed growth profiles for a student or their family (Phase 70): plain words, what each dimension means, the kind
 * and date of the evidence behind each note, and the child's own earlier note. Never a score or a comparison with
 * other children.
 */
export function FamilyGrowth({ views }: { views: SnapshotView[] }) {
  if (views.length === 0) return <p>{m.familyNone}</p>;
  return (
    <div className="flex flex-col gap-6">
      {views.map((v) => (
        <article key={v.id} className={cn(cardClass, "flex flex-col gap-3")}>
          <h2 className="text-lg font-semibold">
            {m.period
              .replace("{from}", dayLabel(v.periodStart))
              .replace("{to}", dayLabel(v.periodEnd))}
          </h2>
          {v.summary ? <p>{v.summary}</p> : null}
          <dl className="flex flex-col gap-3">
            {v.dimensions.map((d) => (
              <div key={d.dimensionId} className="flex flex-col gap-1">
                <dt className="font-medium">{d.name}</dt>
                <dd className="text-sm text-ink-muted">{d.meaning}</dd>
                {d.enoughEvidence ? (
                  <>
                    <dd>{d.level ? `${d.note} (${d.level})` : d.note}</dd>
                    <dd className="text-sm text-ink-muted">
                      {fill(m.basedOn, {
                        list: d.evidence
                          .map((e) =>
                            e.on
                              ? `${m.evidenceKinds[e.kind]}, ${dayLabel(e.on)}`
                              : m.evidenceKinds[e.kind],
                          )
                          .join("; "),
                      })}
                    </dd>
                  </>
                ) : (
                  <dd>{m.notEnough}</dd>
                )}
                {d.earlier ? (
                  <dd className="text-sm text-ink-muted">
                    {m.earlier
                      .replace("{date}", dayLabel(d.earlier.periodEnd))
                      .replace("{note}", d.earlier.note)}
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>
        </article>
      ))}
    </div>
  );
}
