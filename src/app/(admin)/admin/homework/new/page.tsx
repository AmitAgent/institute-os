import { PageHeader } from "@/components/ui/page-header";
import { LearningItemForm } from "@/components/learning/learning-forms";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import {
  listLearningGroupChoices,
  listLearningSubjectChoices,
} from "@/modules/learning";
import { createItemAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.homework;

/** New homework or resource (Phase 23B.1). Offers only the groups the person may give it to. */
export default async function NewHomeworkPage() {
  const access = await requirePermission("homework.read");
  const db = getDb();
  const groups = await listLearningGroupChoices(db, access);
  const subjects = await listLearningSubjectChoices(db, access, [
    ...new Set(groups.map((g) => g.branchProgramId)),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/homework", label: m.back }}
        title={m.newItem}
        description={m.newIntro}
      />
      {groups.length === 0 ? (
        <EmptyState title={m.noGroups} body="" />
      ) : (
        <LearningItemForm
          action={createItemAction}
          groups={groups.map((g) => ({ value: g.key, label: g.label }))}
          subjects={subjects.map((s) => ({ value: s.value, label: s.label }))}
        />
      )}
    </div>
  );
}
