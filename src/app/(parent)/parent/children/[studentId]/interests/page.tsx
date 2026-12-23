import Link from "next/link";
import { notFound } from "next/navigation";
import { InterestsPanel } from "@/components/education/experience-parts";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { childInterests, listMyChildren } from "@/modules/parent-portal";
import { addChildInterestAction, deleteChildInterestAction } from "./actions";

export const dynamic = "force-dynamic";

/** A linked child's optional interests (Phase 72, ADR-0077): add or delete; never required. */
export default async function ChildInterestsPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const [interests, children] = await Promise.all([
    childInterests(getDb(), access, studentId),
    listMyChildren(getDb(), access),
  ]);
  const child = children.find((c) => c.studentId === studentId);
  if (!child) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/parent/children/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {child.fullName}
      </Link>
      <h1 className="text-wrap-name text-2xl font-semibold">
        {child.fullName}
      </h1>
      {interests === null ? (
        <p>{messages.experience.off}</p>
      ) : (
        <InterestsPanel
          interests={interests}
          intro={messages.experience.interests.guardianIntro}
          add={addChildInterestAction}
          remove={deleteChildInterestAction}
          extra={{ studentId }}
        />
      )}
    </div>
  );
}
