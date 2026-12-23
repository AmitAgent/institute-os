import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getHomeTips } from "@/modules/education/interventions";
import { asInterventionNotice } from "@/modules/education/interventions-notices";
import { requirePermission } from "@/modules/identity-access/context";
import { tipsAction } from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.interventions;

/** "How to help at home" for one concept (Phase 64): the only free text in the weekly parent note. */
export default async function HomeTipsPage({
  params,
  searchParams,
}: {
  params: Promise<{ conceptId: string }>;
  searchParams: Promise<{ saved?: string; notice?: string; group?: string }>;
}) {
  const access = await requirePermission("interventions.manage");
  const { conceptId } = await params;
  const [tips, query] = await Promise.all([
    getHomeTips(getDb(), access, conceptId),
    searchParams,
  ]);
  if (!tips) notFound();
  const notice = asInterventionNotice(query.notice);
  const group = /^(section|batch):[\w-]+$/.test(query.group ?? "")
    ? query.group!
    : null;
  const back = `/admin/interventions/tips/${tips.conceptId}${group ? `?group=${encodeURIComponent(group)}` : ""}`;
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <Link
        href={
          group
            ? `/admin/insights/${tips.conceptId}?group=${encodeURIComponent(group)}`
            : "/admin/interventions"
        }
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {group ? m.backToConcept : m.back}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {m.tipsTitle.replace("{concept}", tips.conceptTitle)}
      </h1>
      <p className="text-slate-700">{tips.subjectName}</p>
      <p className="text-slate-700">{m.tipsIntro}</p>
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}
      <form action={tipsAction} className="flex flex-col gap-3">
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="conceptId" value={tips.conceptId} />
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.tipEn}</span>
          <textarea
            name="tip_en"
            maxLength={300}
            rows={3}
            defaultValue={tips.tips.en}
            className="rounded-md border border-slate-500 p-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.tipHi}</span>
          <textarea
            name="tip_hi"
            lang="hi"
            maxLength={300}
            rows={3}
            defaultValue={tips.tips.hi}
            className="rounded-md border border-slate-500 p-2"
          />
        </label>
        <p className="text-sm text-slate-700">{m.tipHint}</p>
        <Button type="submit" className="self-start">
          {m.saveTip}
        </Button>
      </form>
    </div>
  );
}
