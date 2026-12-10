import Link from "next/link";
import { notFound } from "next/navigation";
import {
  LinkAccountForm,
  StaffButtonForm,
  StaffForm,
} from "@/components/staff/staff-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, canAccessBranch } from "@/modules/identity-access/policy";
import {
  EMPLOYMENT_STATUS_LABELS,
  StaffNotFoundError,
  employmentStatusOptions,
  formatStaffDate,
  getStaff,
  listLinkableAccounts,
  listStaffBranchOptions,
} from "@/modules/staff";
import {
  archiveStaffAction,
  linkStaffAccountAction,
  restoreStaffAction,
  unlinkStaffAccountAction,
  updateStaffAction,
} from "../actions";

const m = messages.staff;

/**
 * One staff record. Portal access is enough to open it; the service then shows it only to someone with `staff.read`
 * in the record's home branch, or to the person the record is linked to (their own profile). Anyone else gets "not
 * found", the same as for another institute's record.
 */
export default async function StaffProfilePage({
  params,
}: {
  params: Promise<{ staffId: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const { staffId } = await params;
  let person;
  try {
    person = await getStaff(getDb(), access, staffId);
  } catch (error) {
    if (error instanceof StaffNotFoundError) notFound();
    throw error;
  }
  const canManage =
    can(access, "staff.manage") && canAccessBranch(access, person.homeBranchId);
  const canEdit = canManage && !person.archivedAt;
  const [branches, accounts] = canEdit
    ? await Promise.all([
        listStaffBranchOptions(getDb(), access),
        person.account
          ? Promise.resolve([])
          : listLinkableAccounts(getDb(), access),
      ])
    : [[], []];

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {can(access, "staff.read") ? (
        <Link
          href="/admin/staff"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.backToStaff}
        </Link>
      ) : null}
      <h1 className="text-2xl font-semibold">{person.fullName}</h1>
      {person.archivedAt ? (
        <Alert variant="info">{m.archivedNote}</Alert>
      ) : null}

      <section
        aria-labelledby="details-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="details-heading" className="text-lg font-semibold">
          {m.detailsHeading}
        </h2>
        {canEdit ? (
          <StaffForm
            action={updateStaffAction}
            staffId={person.id}
            branches={branches.map((b) => ({ value: b.id, label: b.name }))}
            statuses={employmentStatusOptions}
            current={{
              fullName: person.fullName,
              homeBranchId: person.homeBranchId,
              employmentStatus: person.employmentStatus,
              subjectExpertise: person.subjectExpertise ?? "",
              joinedOn: person.joinedOn ?? "",
              leftOn: person.leftOn ?? "",
            }}
          />
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-medium">{m.homeBranch}</dt>
              <dd>{person.homeBranchName}</dd>
              <dt className="font-medium">{m.employmentStatus}</dt>
              <dd>{EMPLOYMENT_STATUS_LABELS[person.employmentStatus]}</dd>
              <dt className="font-medium">{m.colExpertise}</dt>
              <dd>{person.subjectExpertise ?? "—"}</dd>
              <dt className="font-medium">{m.joinedOn}</dt>
              <dd>{formatStaffDate(person.joinedOn)}</dd>
              {person.leftOn ? (
                <>
                  <dt className="font-medium">{m.leftOn}</dt>
                  <dd>{formatStaffDate(person.leftOn)}</dd>
                </>
              ) : null}
            </dl>
            {!canManage ? (
              <Alert variant="info">
                {person.isOwn ? m.ownProfileNote : m.readOnlyNote}
              </Alert>
            ) : null}
          </>
        )}
      </section>

      <section
        aria-labelledby="account-heading"
        className="flex flex-col gap-3 border-t border-slate-300 pt-4"
      >
        <h2 id="account-heading" className="text-lg font-semibold">
          {m.accountHeading}
        </h2>
        {canManage ? <p className="text-slate-700">{m.accountIntro}</p> : null}
        {person.account ? (
          <>
            <p>
              <span className="font-medium">{person.account.name}</span> (
              {person.account.email})
            </p>
            {!person.account.active ? (
              <Alert variant="info">{m.accountRevoked}</Alert>
            ) : null}
            {canManage ? (
              <StaffButtonForm
                action={unlinkStaffAccountAction}
                staffId={person.id}
                label={m.unlink}
                pendingLabel={m.unlinking}
              />
            ) : null}
          </>
        ) : (
          <>
            <p>{m.accountNone}</p>
            {canEdit ? (
              accounts.length > 0 ? (
                <LinkAccountForm
                  action={linkStaffAccountAction}
                  staffId={person.id}
                  accounts={accounts.map((a) => ({
                    value: a.membershipId,
                    label: `${a.name} (${a.email})`,
                  }))}
                />
              ) : (
                <Alert variant="info">{m.noLinkableAccounts}</Alert>
              )
            ) : null}
          </>
        )}
      </section>

      {canManage ? (
        <section
          aria-labelledby="archive-heading"
          className="flex flex-col gap-3 border-t border-slate-300 pt-4"
        >
          <h2 id="archive-heading" className="text-lg font-semibold">
            {m.archiveHeading}
          </h2>
          <p className="text-slate-700">{m.archiveIntro}</p>
          {person.archivedAt ? (
            <StaffButtonForm
              action={restoreStaffAction}
              staffId={person.id}
              label={m.restore}
              pendingLabel={m.restoring}
            />
          ) : (
            <StaffButtonForm
              action={archiveStaffAction}
              staffId={person.id}
              label={m.archive}
              pendingLabel={m.archiving}
              variant="danger"
            />
          )}
        </section>
      ) : null}
    </div>
  );
}
