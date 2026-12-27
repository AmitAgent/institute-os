import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActivityContentView } from "@/components/education/activity-view";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  ActivityNotFoundError,
  ActivityStateError,
  previewActivity,
} from "@/modules/education/activities";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.activities;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/** The teacher sees an activity as a student of the chosen age band would (Phase 61); another band is refused. */
export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<{ band?: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const { activityId } = await params;
  const band = (await searchParams).band ?? "";
  const back = (
    <Link
      href={`/admin/activities/${activityId}`}
      className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
    >
      {m.back}
    </Link>
  );
  let preview;
  try {
    preview = await previewActivity(getDb(), access, activityId, band);
  } catch (error) {
    if (error instanceof ActivityNotFoundError) notFound();
    if (error instanceof ActivityStateError)
      return (
        <div className="flex max-w-3xl flex-col gap-4">
          {back}
          <Alert variant="warning">
            {fill(m.previewWrong, { reason: error.message })}
          </Alert>
        </div>
      );
    throw error;
  }
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      {back}
      <PageHeader
        title={fill(m.previewTitle, { title: preview.title })}
        description={fill(m.previewIntro, { band: preview.bandName })}
      />
      <div className="rounded-card border border-line bg-surface p-card shadow-card">
        <ActivityContentView
          content={preview.content}
          answers={false}
          lang="hi"
        />
      </div>
    </div>
  );
}
