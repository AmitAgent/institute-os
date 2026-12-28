import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  StaffAssignmentTable,
  TeacherAssignmentTable,
} from "@/components/staff/assignment-tables";
import {
  LinkAccountForm,
  StaffButtonForm,
  StaffForm,
  StaffPairForm,
} from "@/components/staff/staff-forms";
import { Alert } from "@/components/ui/alert";
import { ButtonLink } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { listPairOptions } from "@/modules/academics-school";
import { formatPaise } from "@/modules/finance";
import {
  getRequestMaintenance,
  requirePermission,
} from "@/modules/identity-access/context";
import { can, canAccessBranch } from "@/modules/identity-access/policy";
import {
  EMPLOYMENT_STATUS_LABELS,
  StaffNotFoundError,
  employmentStatusOptions,
  formatStaffDate,
  getStaff,
  institutionToday,
  listLinkableAccounts,
  listMyTeacherAssignments,
  listStaffAssignments,
  listStaffBranchOptions,
  listTeacherAssignments,
  staffTypeLabel,
  staffTypeOptions,
} from "@/modules/staff";
import { staffPayments } from "@/modules/salary";
import {
  assignStaffPairAction,
  endStaffAssignmentAction,
  endTeacherAssignmentAction,
} from "../assignment-actions";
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

  const db = getDb();
  const seesStaff = can(access, "staff.read");
  const seesTeaching = seesStaff && can(access, "academics.read");
  const canPlace =
    canEdit &&
    person.employmentStatus !== "left" &&
    can(access, "academics.read");
  const [today, pairs, teaching, pairOptions] = await Promise.all([
    institutionToday(db, access.tenantId),
    seesStaff ? listStaffAssignments(db, access, person.id) : [],
    seesTeaching
      ? listTeacherAssignments(db, access, { staffId: person.id })
      : person.isOwn
        ? listMyTeacherAssignments(db, access)
        : [],
    canPlace ? listPairOptions(db, access) : [],
  ]);
  const seesSalary =
    can(access, "salary.read") && canAccessBranch(access, person.homeBranchId);
  // This page stays open while the institute is blocked; salary does not (ADR-0062).
  const gone = person.employmentStatus === "left" || person.archivedAt !== null;
  const owed =
    seesSalary && gone && (await getRequestMaintenance())?.state !== "blocked"
      ? (await staffPayments(db, access, person.id)).advances.reduce(
          (sum, a) => sum + a.balancePaise,
          0,
        )
      : 0;
  const canEndTeaching = seesTeaching && can(access, "academics.manage");

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      {can(access, "staff.read") ? (
        <Link
          href="/admin/staff"
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.backToStaff}
        </Link>
      ) : null}
      <PageHeader
        title={person.fullName}
        actions={
          <>
            {person.isOwn ? (
              <ButtonLink variant="secondary" href="/admin/staff/me/salary">
                {messages.salary.slip.mine}
              </ButtonLink>
            ) : null}
            {seesSalary ? (
              <ButtonLink
                variant="secondary"
                href={`/admin/salary/${person.id}`}
              >
                {messages.salary.profileLink}
              </ButtonLink>
            ) : null}
          </>
        }
      />
      {person.archivedAt ? (
        <Alert variant="info">{m.archivedNote}</Alert>
      ) : null}
      {owed > 0 ? (
        <Alert variant="warning">
          {fill(messages.salary.advance.owedByLeaver, {
            name: person.fullName,
            amount: formatPaise(owed),
          })}
        </Alert>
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
            types={staffTypeOptions}
            current={{
              fullName: person.fullName,
              homeBranchId: person.homeBranchId,
              employmentStatus: person.employmentStatus,
              subjectExpertise: person.subjectExpertise ?? "",
              joinedOn: person.joinedOn ?? "",
              leftOn: person.leftOn ?? "",
              staffType: person.staffType ?? "",
              staffTypeOther: person.staffTypeOther ?? "",
              emergencyContactName: person.emergencyContactName ?? "",
              emergencyContactRelation: person.emergencyContactRelation ?? "",
              emergencyContactPhone: person.emergencyContactPhone ?? "",
            }}
          />
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-medium">{m.colType}</dt>
              <dd>{staffTypeLabel(person.staffType, person.staffTypeOther)}</dd>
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
              {person.emergencyContactName ? (
                <>
                  <dt className="font-medium">{m.emergencyLabel}</dt>
                  <dd>
                    {[
                      person.emergencyContactName,
                      person.emergencyContactRelation,
                      person.emergencyContactPhone,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </dd>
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
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="account-heading" className="text-lg font-semibold">
          {m.accountHeading}
        </h2>
        {canManage ? <p className="text-ink-muted">{m.accountIntro}</p> : null}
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

      <section
        aria-labelledby="pairs-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="pairs-heading" className="text-lg font-semibold">
          {m.pairsHeading}
        </h2>
        {seesStaff ? (
          <>
            <p className="text-ink-muted">{m.pairsIntro}</p>
            <StaffAssignmentTable
              rows={pairs}
              {...(canManage ? { endAction: endStaffAssignmentAction } : {})}
            />
            {canPlace && pairOptions.length > 0 ? (
              <StaffPairForm
                action={assignStaffPairAction}
                staffId={person.id}
                pairs={pairOptions.map((p) => ({
                  value: p.id,
                  label: `${p.branchName} · ${p.programName}`,
                }))}
                today={today}
              />
            ) : null}
          </>
        ) : (
          <Alert variant="info">{m.pairsNeedPermission}</Alert>
        )}
      </section>

      <section
        aria-labelledby="teaching-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="teaching-heading" className="text-lg font-semibold">
          {m.teachingHeading}
        </h2>
        {seesTeaching || person.isOwn ? (
          <>
            <p className="text-ink-muted">{m.teachingIntro}</p>
            <TeacherAssignmentTable
              rows={teaching}
              show="group"
              {...(canEndTeaching
                ? { endAction: endTeacherAssignmentAction }
                : {})}
            />
          </>
        ) : (
          <Alert variant="info">{m.teachingNeedPermission}</Alert>
        )}
      </section>

      {canManage ? (
        <section
          aria-labelledby="archive-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="archive-heading" className="text-lg font-semibold">
            {m.archiveHeading}
          </h2>
          <p className="text-ink-muted">{m.archiveIntro}</p>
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
