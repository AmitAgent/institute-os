import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonForm } from "@/components/exams/exam-forms";
import { Badge } from "@/components/exams/exam-parts";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { getStaffLearningItem } from "@/modules/learning";
import { archiveItemAction, publishItemAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.homework;

/** One homework or resource item for staff who may read it (Phase 23B.1); anyone else gets 404. */
export default async function HomeworkItemPage({
  params,
}: {
  params: Promise<{ itemId: string }>;
}) {
  const access = await requirePermission("homework.read");
  const { itemId } = await params;
  const item = await getStaffLearningItem(getDb(), access, itemId);
  if (!item) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href="/admin/homework"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-2">
        <h1 className="text-wrap-name text-2xl font-semibold">{item.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-slate-700">
          <Badge>{m.kinds[item.kind]}</Badge>
          <Badge>{m.status[item.status]}</Badge>
          {item.subjectName ? <span>{item.subjectName}</span> : null}
          {item.dueOn ? (
            <span>{m.due.replace("{date}", item.dueOn)}</span>
          ) : null}
        </p>
        <p className="text-sm text-slate-700">
          {m.forGroups.replace("{groups}", item.groups.join(", "))} ·{" "}
          {m.by.replace("{name}", item.createdByName)}
        </p>
      </div>
      {item.status === "draft" ? (
        <Alert variant="info">{m.draftNote}</Alert>
      ) : item.status === "published" ? (
        <Alert variant="info">{m.frozenNote}</Alert>
      ) : null}
      {item.body ? (
        <p className="whitespace-pre-line text-slate-900">{item.body}</p>
      ) : null}
      {item.fileName ? (
        <a
          href={`/admin/homework/${item.id}/file`}
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.download.replace("{name}", item.fileName)}
        </a>
      ) : null}
      {item.canChange ? (
        <div className="flex flex-wrap gap-3">
          {item.status === "draft" ? (
            <ButtonForm
              action={publishItemAction}
              hidden={{ itemId: item.id }}
              label={m.publish}
              pendingLabel={m.publishing}
              variant="primary"
            />
          ) : null}
          <ButtonForm
            action={archiveItemAction}
            hidden={{ itemId: item.id }}
            label={m.archive}
            pendingLabel={m.archiving}
            variant="danger"
          />
        </div>
      ) : null}
    </div>
  );
}
