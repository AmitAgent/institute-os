import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myChildPickups } from "@/modules/parent-portal";
import { addMyPersonAction, revokeMyPersonAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.pickups;
const time = (d: Date) =>
  d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  });

/** A guardian's own child's authorised pickup people and pickup history (Phase 77). */
export default async function ChildPickupsPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const { outcome } = await searchParams;
  const data = await myChildPickups(getDb(), access, studentId);
  if (!data) notFound();
  const hidden = <input type="hidden" name="studentId" value={studentId} />;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: `/parent/children/${studentId}`, label: data.child }}
        title={m.familyTitle}
        description={m.familyIntro}
      />
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <Card id="people" title={m.people}>
        {data.people.length === 0 ? <p>{m.noPeople}</p> : null}
        <ul className="flex flex-col divide-y divide-line *:first:pt-0 *:last:pb-0">
          {data.people.map((p) => (
            <li key={p.id} className="flex flex-col gap-1 py-3">
              <span
                className={
                  p.revoked || p.expired ? "text-ink-muted line-through" : ""
                }
              >
                {p.fullName} · {p.relationship} · {p.phone}
              </span>
              <span className="text-sm">
                {p.revoked
                  ? m.revoked
                  : p.expired
                    ? m.expired
                    : p.validUntil
                      ? m.validUntil.replace("{date}", p.validUntil)
                      : ""}
              </span>
              {!p.revoked ? (
                <form action={revokeMyPersonAction}>
                  {hidden}
                  <input type="hidden" name="personId" value={p.id} />
                  <Button
                    type="submit"
                    variant="secondary"
                    className="self-start"
                  >
                    {m.revoke}
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
      <Card title={m.addTitle}>
        <form
          action={addMyPersonAction}
          className="flex max-w-xl flex-col gap-3"
        >
          {hidden}
          <label className="flex flex-col gap-1">
            {m.fullName}
            <Input name="fullName" required maxLength={120} />
          </label>
          <label className="flex flex-col gap-1">
            {m.relationship}
            <Input name="relationship" required maxLength={60} />
          </label>
          <label className="flex flex-col gap-1">
            {m.mobile}
            <Input
              name="phone"
              type="tel"
              inputMode="tel"
              required
              maxLength={20}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.validUntilLabel}
            <Input name="validUntil" type="date" />
          </label>
          <Button type="submit" variant="secondary" className="self-start">
            {m.add}
          </Button>
        </form>
      </Card>
      <Card id="history" title={m.historyTitle}>
        {data.history.length === 0 ? <p>{m.historyNone}</p> : null}
        <ul className="flex flex-col gap-1">
          {data.history.map((h, i) => (
            <li key={i}>
              {time(h.at)} ·{" "}
              {m.outcomes[h.outcome].replace("{name}", h.collectorName)}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
