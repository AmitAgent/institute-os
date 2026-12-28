import Link from "next/link";
import { notFound } from "next/navigation";
import {
  EditLinkForm,
  LinkExistingForm,
  RevokeLinkForm,
  VerifyLinkForm,
} from "@/components/students/link-forms";
import {
  LinkStatusBadge,
  linkStatusKind,
} from "@/components/students/link-status";
import { StepForm } from "@/components/admissions/step-form";
import { BatchChoiceForm } from "@/components/academics/batch-assignment-forms";
import { PlacementForm } from "@/components/academics/forms";
import { StudentForm } from "@/components/students/student-form";
import {
  CreatePortalAccessForm,
  RevokePortalAccessForm,
} from "@/components/students/portal-access-forms";
import { getStudentPortalAccess } from "@/modules/students/student-portal-access";
import {
  createStudentPortalAction,
  revokeStudentPortalAction,
} from "../portal-actions";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button, ButtonLink } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import { StudentNotFoundError } from "@/modules/students/errors";
import {
  METHOD_LABELS,
  NEW_LINK_DEFAULTS,
  RELATIONSHIP_LABELS,
  formatDate,
  formatDateOfBirth,
  linkOptions,
  methodOptions,
} from "@/modules/students/format";
import { listGuardians } from "@/modules/students/guardians";
import { ENROLLMENT_STATUS_LABELS } from "@/modules/admissions/application-format";
import {
  listAssignableBatches,
  listAssignmentsForEnrollment,
} from "@/modules/academics-coaching";
import {
  listPlaceableSections,
  listPlacementsForEnrollment,
} from "@/modules/academics-school";
import { listEnrollmentsForStudent } from "@/modules/students/enrollments";
import { listFeeAccountsForStudent } from "@/modules/finance/accounts";
import { listLinksForStudent } from "@/modules/students/links";
import { getStudent } from "@/modules/students/students";
import { parseSearch } from "@/modules/students/validators";
import {
  linkGuardianAction,
  revokeLinkAction,
  updateLinkAction,
  updateStudentAction,
  verifyLinkAction,
} from "../actions";
import {
  setEnrollmentGuardianVisibilityAction,
  setEnrollmentStatusAction,
} from "../../admissions/applications/actions";
import {
  assignBatchAction,
  endBatchAction,
  moveBatchAction,
} from "../batch-assignment-actions";
import {
  placeEnrollmentAction,
  removePlacementAction,
} from "../placement-actions";

const m = messages.students;
const en = messages.enrollments;
const co = messages.coaching;

/** A phone number reduced to what a `tel:` link accepts. */
const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default async function StudentDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ find?: string; batch?: string }>;
}) {
  const access = await requirePermission("students.read");
  const tenant = await requireTenant();
  const { studentId } = await params;
  const query = await searchParams;
  const find = parseSearch(query.find);
  const chosenBatch = /^[0-9a-f-]{36}$/i.test(query.batch ?? "")
    ? query.batch!
    : "";
  let student;
  try {
    student = await getStudent(getDb(), access, studentId);
  } catch (error) {
    // Missing, another institute's, or hidden from a branch-limited person: all the same answer.
    if (error instanceof StudentNotFoundError) notFound();
    throw error;
  }
  const wide = hasAllBranches(access);
  const canEdit = can(access, "students.manage") && wide;
  const canSeeGuardians = can(access, "guardians.read");
  const canLink = can(access, "guardians.manage") && wide;
  const canVerify = can(access, "guardians.verify") && wide;
  const links = canSeeGuardians
    ? await listLinksForStudent(getDb(), access, student.id)
    : [];
  const linkedIds = new Set(links.map((link) => link.guardianId));
  const candidates =
    canLink && find
      ? (await listGuardians(getDb(), access, { search: find })).items.filter(
          (guardian) => !linkedIds.has(guardian.id),
        )
      : [];
  const timeZone = tenant.settings.timezone;
  // Phase 47: the student's own portal login, for those who may give one (every branch).
  const studentPortal =
    can(access, "students.portal") && wide
      ? await getStudentPortalAccess(getDb(), access, student.id)
      : null;
  const sp = messages.studentPortal;
  const enrollments = await listEnrollmentsForStudent(
    getDb(),
    access,
    student.id,
  );
  // Fee account per enrollment (Phase 15B): read-only, shown only with fees.read.
  const canSeeFees = can(access, "fees.read");
  const feeAccounts = canSeeFees
    ? await listFeeAccountsForStudent(getDb(), access, student.id)
    : new Map();

  // Class and section: shown for school enrollments only. Changing needs enrollments.manage and academics.read.
  const canPlace =
    can(access, "enrollments.manage") && can(access, "academics.read");
  const placementInfo = new Map(
    await Promise.all(
      enrollments
        .filter((enrollment) => enrollment.academicModel === "school")
        .map(async (enrollment) => {
          const [placements, sections] = await Promise.all([
            listPlacementsForEnrollment(getDb(), access, enrollment.id),
            canPlace && enrollment.status === "active"
              ? listPlaceableSections(getDb(), access, enrollment.id)
              : Promise.resolve([]),
          ]);
          return [enrollment.id, { placements, sections }] as const;
        }),
    ),
  );

  // Batches: shown for coaching enrollments only. Changing needs enrollments.manage and academics.read.
  const batchInfo = new Map(
    await Promise.all(
      enrollments
        .filter((enrollment) => enrollment.academicModel === "coaching")
        .map(async (enrollment) => {
          const [assignments, options] = await Promise.all([
            listAssignmentsForEnrollment(getDb(), access, enrollment.id),
            canPlace && enrollment.status === "active"
              ? listAssignableBatches(getDb(), access, enrollment.id)
              : Promise.resolve([]),
          ]);
          return [enrollment.id, { assignments, options }] as const;
        }),
    ),
  );

  return (
    <div className="flex max-w-4xl flex-col gap-stack">
      <PageHeader
        back={{ href: "/admin/students", label: m.backToStudents }}
        title={student.fullName}
        description={
          student.admissionNumber
            ? `${en.admissionNumber}: ${student.admissionNumber}`
            : undefined
        }
        actions={
          <>
            {can(access, "students.learning_history") ? (
              <ButtonLink
                variant="secondary"
                href={`/admin/students/${student.id}/history`}
              >
                {messages.continuity.open}
              </ButtonLink>
            ) : null}
            {can(access, "growth.record") ? (
              <ButtonLink
                variant="secondary"
                href={`/admin/students/${student.id}/growth`}
              >
                {messages.growthProfile.open}
              </ButtonLink>
            ) : null}
            {can(access, "certificates.manage") ? (
              <ButtonLink
                variant="secondary"
                href={`/admin/students/${student.id}/certificates`}
              >
                {messages.documents.open}
              </ButtonLink>
            ) : null}
            {can(access, "parent_updates.write") ? (
              <ButtonLink
                variant="secondary"
                href={`/admin/parent-updates/new?student=${student.id}`}
              >
                {messages.parentUpdates.newFor}
              </ButtonLink>
            ) : null}
          </>
        }
      />

      <Card id="details-heading" title={m.studentDetailsHeading}>
        {canEdit ? (
          <StudentForm
            action={updateStudentAction}
            studentId={student.id}
            fullName={student.fullName}
            dateOfBirth={student.dateOfBirth ?? ""}
            gender={student.gender ?? ""}
          />
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-medium">{m.colName}</dt>
              <dd>{student.fullName}</dd>
              <dt className="font-medium">{m.colDob}</dt>
              <dd>{formatDateOfBirth(student.dateOfBirth)}</dd>
              {student.gender ? (
                <>
                  <dt className="font-medium">{m.colGender}</dt>
                  <dd>{m.genders[student.gender]}</dd>
                </>
              ) : null}
            </dl>
            <Alert variant="info">{m.studentReadOnly}</Alert>
          </>
        )}
      </Card>

      {studentPortal ? (
        <Card id="student-portal-heading" title={sp.adminHeading}>
          <p className="text-ink-muted">{sp.adminIntro}</p>
          {studentPortal.status === "active" ? (
            <>
              <p>{sp.adminActive.replace("{email}", studentPortal.email)}</p>
              <RevokePortalAccessForm
                action={revokeStudentPortalAction}
                guardianId={student.id}
                hiddenName="studentId"
              />
            </>
          ) : studentPortal.mayCreate ? (
            <>
              <p>{sp.adminNone}</p>
              <CreatePortalAccessForm
                action={createStudentPortalAction}
                guardianId={student.id}
                hiddenName="studentId"
              />
            </>
          ) : (
            <Alert variant="info">{sp.adminNeedsEnrollment}</Alert>
          )}
        </Card>
      ) : null}

      <Card id="admission-heading" title={en.heading}>
        <p>
          <span className="font-medium">{en.admissionNumber}:</span>{" "}
          {student.admissionNumber ?? en.noAdmissionNumber}
        </p>
        <p className="text-ink-muted">{en.intro}</p>
        {!hasAllBranches(access) ? (
          <Alert variant="info">{en.limitedView}</Alert>
        ) : null}
        {enrollments.length === 0 ? <p>{en.none}</p> : null}
        <ul className="flex flex-col gap-4">
          {enrollments.map((enrollment) => (
            <li
              key={enrollment.id}
              className="flex flex-col gap-3 rounded-card border border-line p-4"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-lg font-medium">
                  {enrollment.programName} · {enrollment.branchName}
                </span>
                <Badge
                  tone={enrollment.status === "active" ? "success" : "neutral"}
                >
                  {ENROLLMENT_STATUS_LABELS[enrollment.status]}
                </Badge>
              </div>
              <p className="text-sm text-ink">
                {en.colSince}: {formatDate(enrollment.activatedAt, timeZone)}
              </p>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span>
                  {enrollment.visibleToGuardians
                    ? en.parentsSee
                    : en.parentsDoNotSee}
                </span>
                {can(access, "enrollments.manage") ? (
                  <StepForm
                    action={setEnrollmentGuardianVisibilityAction}
                    hidden={{
                      enrollmentId: enrollment.id,
                      visible: enrollment.visibleToGuardians ? "false" : "true",
                    }}
                    submitLabel={
                      enrollment.visibleToGuardians
                        ? en.hideFromGuardians
                        : en.showToGuardians
                    }
                    pendingLabel={en.savingVisibility}
                  />
                ) : null}
              </div>
              {enrollment.nextStatuses.length > 0 ? (
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                    {en.changeHeading}
                  </summary>
                  <div className="pt-2">
                    <StepForm
                      action={setEnrollmentStatusAction}
                      hidden={{ enrollmentId: enrollment.id }}
                      submitLabel={en.saveStatus}
                      pendingLabel={en.savingStatus}
                      choice={{
                        name: "status",
                        label: en.changeTo,
                        placeholder: "…",
                        options: enrollment.nextStatuses.map((value) => ({
                          value,
                          label: ENROLLMENT_STATUS_LABELS[value],
                        })),
                      }}
                      reason={{ label: en.reason, hint: en.reasonHint }}
                    />
                  </div>
                </details>
              ) : null}
              {enrollment.academicModel === "school" ? (
                <PlacementBlock
                  enrollmentId={enrollment.id}
                  active={enrollment.status === "active"}
                  canPlace={canPlace}
                  timeZone={timeZone}
                  info={placementInfo.get(enrollment.id)}
                />
              ) : (
                <BatchesBlock
                  chosen={chosenBatch}
                  enrollmentId={enrollment.id}
                  active={enrollment.status === "active"}
                  canChange={canPlace}
                  timeZone={timeZone}
                  info={batchInfo.get(enrollment.id)}
                />
              )}
              {canSeeFees ? (
                <div className="flex flex-col gap-1 border-t border-line pt-3">
                  <h4 className="font-semibold">
                    {messages.fees.accountHeading}
                  </h4>
                  <p className="text-sm text-ink-muted">
                    {feeAccounts.has(enrollment.id)
                      ? messages.fees.accountOpened.replace(
                          "{date}",
                          formatDate(
                            feeAccounts.get(enrollment.id)!.openedAt,
                            timeZone,
                          ),
                        )
                      : messages.fees.accountMissing}
                  </p>
                  {feeAccounts.has(enrollment.id) ? (
                    <Link
                      href={`/admin/fees/accounts/${feeAccounts.get(enrollment.id)!.id}`}
                      className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                    >
                      {messages.fees.openAccount}
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Card>

      <Card id="guardians-heading" title={m.guardiansHeading} className="gap-4">
        {!canSeeGuardians ? (
          <Alert variant="info">{m.guardiansNeedPermission}</Alert>
        ) : (
          <>
            <p className="text-ink-muted">{m.guardiansIntro}</p>
            {links.length === 0 ? <p>{m.noLinks}</p> : null}
            {!links.some((link) => link.grantsAccess) ? (
              <Alert variant="warning">{m.warnNoGuardianAccess}</Alert>
            ) : !links.some(
                (link) => link.grantsAccess && link.mayReceiveMessages,
              ) ? (
              <Alert variant="warning">{m.warnNoGuardianMessages}</Alert>
            ) : null}
            <ul className="flex flex-col gap-4">
              {links.map((link) => {
                const kind = linkStatusKind(link);
                const values = {
                  relationshipType: link.relationshipType,
                  isPrimaryContact: link.isPrimaryContact,
                  mayReceiveMessages: link.mayReceiveMessages,
                  mayAppearInPromos: link.mayAppearInPromos,
                  permittedAccess: link.permittedAccess as string[],
                };
                return (
                  <li
                    key={link.id}
                    className="flex flex-col gap-3 rounded-card border border-line p-4"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <Link
                        href={`/admin/guardians/${link.guardianId}`}
                        className="inline-flex min-h-11 items-center text-lg font-medium font-medium text-brand underline underline-offset-4"
                      >
                        {link.guardianName}
                      </Link>
                      <span>{RELATIONSHIP_LABELS[link.relationshipType]}</span>
                      <LinkStatusBadge kind={kind} />
                    </div>
                    <p>
                      <a
                        href={telHref(link.guardianPhone)}
                        className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                      >
                        {link.guardianPhone}
                      </a>
                    </p>
                    {link.verificationStatus === "verified" &&
                    link.verificationMethod &&
                    link.verifiedAt ? (
                      <p className="text-sm text-ink">
                        {m.verifiedBy
                          .replace(
                            "{method}",
                            METHOD_LABELS[link.verificationMethod],
                          )
                          .replace(
                            "{date}",
                            formatDate(link.verifiedAt, timeZone),
                          )}
                      </p>
                    ) : null}
                    {link.revokedAt ? (
                      <p className="text-sm text-ink">
                        {m.revokedOn.replace(
                          "{date}",
                          formatDate(link.revokedAt, timeZone),
                        )}
                      </p>
                    ) : null}

                    {canLink ? (
                      <details>
                        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                          {m.editLinkHeading}
                        </summary>
                        <div className="pt-2">
                          <EditLinkForm
                            action={updateLinkAction}
                            linkId={link.id}
                            options={linkOptions}
                            values={values}
                            verified={link.verificationStatus === "verified"}
                          />
                        </div>
                      </details>
                    ) : null}

                    {canVerify && !link.grantsAccess ? (
                      <details>
                        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                          {link.accessStatus === "revoked"
                            ? m.verifyRestoreHeading
                            : m.verifyHeading}
                        </summary>
                        <div className="pt-2">
                          <VerifyLinkForm
                            action={verifyLinkAction}
                            linkId={link.id}
                            methods={methodOptions}
                            restoring={link.accessStatus === "revoked"}
                          />
                        </div>
                      </details>
                    ) : null}

                    {canVerify && link.accessStatus !== "revoked" ? (
                      <details>
                        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                          {m.revokeHeading}
                        </summary>
                        <div className="pt-2">
                          <RevokeLinkForm
                            action={revokeLinkAction}
                            linkId={link.id}
                          />
                        </div>
                      </details>
                    ) : null}
                    {!canLink && !canVerify ? (
                      <p className="text-sm text-ink-muted">{m.linkReadOnly}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>

            {canLink ? (
              <div className="flex flex-col gap-4 border-t border-line pt-4">
                <h3 className="text-base font-semibold">
                  {m.linkExistingHeading}
                </h3>
                <form method="get" className="flex flex-wrap items-end gap-2">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="guardian-find"
                      className="text-sm font-medium text-ink"
                    >
                      {m.linkSearchHint}
                    </label>
                    <Input
                      id="guardian-find"
                      name="find"
                      type="search"
                      maxLength={100}
                      defaultValue={find ?? ""}
                    />
                  </div>
                  <Button type="submit" variant="secondary">
                    {m.searchButton}
                  </Button>
                </form>
                {find && candidates.length === 0 ? (
                  <p>{m.noGuardianMatches}</p>
                ) : null}
                <ul className="flex flex-col gap-3">
                  {candidates.map((guardian) => (
                    <li
                      key={guardian.id}
                      className="rounded-card border border-line p-3"
                    >
                      <details>
                        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium font-medium text-brand underline underline-offset-4">
                          {m.linkButton} {guardian.fullName}
                        </summary>
                        <div className="pt-2">
                          <LinkExistingForm
                            action={linkGuardianAction}
                            studentId={student.id}
                            guardianId={guardian.id}
                            options={linkOptions}
                            defaults={NEW_LINK_DEFAULTS}
                          />
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
                <Link
                  href={`/admin/guardians/new?student=${encodeURIComponent(student.id)}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {m.createAndLink}
                </Link>
              </div>
            ) : null}
          </>
        )}
      </Card>
    </div>
  );
}

type PlacementInfo = {
  placements: Awaited<ReturnType<typeof listPlacementsForEnrollment>>;
  sections: Awaited<ReturnType<typeof listPlaceableSections>>;
};

/** The class and section of one school enrollment: where it sits now, earlier placements, and the forms to change it. */
function PlacementBlock({
  enrollmentId,
  active,
  canPlace,
  timeZone,
  info,
}: {
  enrollmentId: string;
  active: boolean;
  canPlace: boolean;
  timeZone: string;
  info: PlacementInfo | undefined;
}) {
  const placements = info?.placements ?? [];
  const sections = info?.sections ?? [];
  const current = placements.filter((placement) => placement.current);
  const earlier = placements.filter((placement) => !placement.current);
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <h3 className="text-base font-semibold">{en.placementHeading}</h3>
      {current.length === 0 ? (
        <p>{en.placementNone}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {current.map((placement) => (
            <li key={placement.id} className="flex flex-col gap-2">
              <p>
                <span className="font-medium">
                  {placement.className} · {placement.sectionName}
                </span>{" "}
                <span className="text-ink">
                  ({en.placementYear} {placement.academicYearName},{" "}
                  {formatDate(placement.placedAt, timeZone)})
                </span>
              </p>
              {canPlace ? (
                <details>
                  <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                    {en.placementRemoveHeading}
                  </summary>
                  <div className="pt-2">
                    <StepForm
                      action={removePlacementAction}
                      hidden={{
                        enrollmentId,
                        academicYearId: placement.academicYearId,
                      }}
                      submitLabel={en.placementRemove}
                      pendingLabel={en.placementSaving}
                      variant="danger"
                      reason={{
                        label: en.placementRemoveReason,
                        hint: en.placementRemoveReasonHint,
                      }}
                    />
                  </div>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canPlace && active ? (
        sections.length === 0 ? (
          <Alert variant="info">{en.placementNoOptions}</Alert>
        ) : (
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
              {current.length > 0 ? en.placementMove : en.placementSave}
            </summary>
            <div className="pt-2">
              <PlacementForm
                action={placeEnrollmentAction}
                enrollmentId={enrollmentId}
                moving={current.length > 0}
                sections={sections.map((section) => ({
                  value: section.id,
                  label: `${section.academicYearName} · ${section.className} · ${section.name}`,
                }))}
              />
            </div>
          </details>
        )
      ) : canPlace && !active ? (
        <p className="text-sm text-ink-muted">{en.placementInactive}</p>
      ) : null}
      {earlier.length > 0 ? (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
            {en.placementHistory} ({earlier.length})
          </summary>
          <ul className="flex flex-col gap-1 pt-2 text-sm">
            {earlier.map((placement) => (
              <li key={placement.id}>
                {placement.academicYearName} · {placement.className} ·{" "}
                {placement.sectionName}:{" "}
                {formatDate(placement.placedAt, timeZone)} →{" "}
                {placement.endedAt
                  ? formatDate(placement.endedAt, timeZone)
                  : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

type BatchInfo = {
  assignments: Awaited<ReturnType<typeof listAssignmentsForEnrollment>>;
  options: Awaited<ReturnType<typeof listAssignableBatches>>;
};

/** "3 of 30 seats free", "full" or "no limit". */
function seatsText(option: BatchInfo["options"][number]) {
  if (option.free === null) return co.batchSeatsNoLimit;
  if (option.free === 0) return co.batchSeatsFull;
  return fill(co.batchSeatsFree, {
    free: option.free,
    capacity: option.capacity ?? "",
  });
}

/** The batches of one coaching enrollment: where it sits now, earlier batches, and the forms to change them. */
function BatchesBlock({
  enrollmentId,
  active,
  canChange,
  timeZone,
  info,
  chosen,
}: {
  enrollmentId: string;
  active: boolean;
  canChange: boolean;
  timeZone: string;
  info: BatchInfo | undefined;
  chosen: string;
}) {
  const assignments = info?.assignments ?? [];
  const options = (info?.options ?? []).map((option) => ({
    value: option.id,
    label: co.batchOption
      .replace("{batch}", option.name)
      .replace("{course}", option.courseName)
      .replace("{seats}", seatsText(option)),
  }));
  const current = assignments.filter((assignment) => assignment.current);
  const earlier = assignments.filter((assignment) => !assignment.current);
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3">
      <h3 className="text-base font-semibold">{co.batchesHeading}</h3>
      {current.length === 0 ? (
        <p>{co.batchesNone}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {current.map((assignment) => (
            <li key={assignment.id} className="flex flex-col gap-2">
              <p>
                <span className="font-medium">
                  <Link
                    href={`/admin/academics/coaching/batches/${assignment.batchId}`}
                    className="underline"
                  >
                    {assignment.batchName}
                  </Link>{" "}
                  · {assignment.courseName}
                </span>{" "}
                <span className="text-ink">
                  ({co.batchSince} {formatDate(assignment.assignedAt, timeZone)}
                  )
                </span>
              </p>
              {canChange ? (
                <>
                  {active && options.length > 0 ? (
                    <details>
                      <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                        {co.batchMove}
                      </summary>
                      <div className="pt-2">
                        <BatchChoiceForm
                          action={moveBatchAction}
                          enrollmentId={enrollmentId}
                          fromBatchId={assignment.batchId}
                          batches={options}
                        />
                      </div>
                    </details>
                  ) : null}
                  <details>
                    <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
                      {co.batchRemove}
                    </summary>
                    <div className="pt-2">
                      <StepForm
                        action={endBatchAction}
                        hidden={{
                          enrollmentId,
                          batchId: assignment.batchId,
                        }}
                        submitLabel={co.batchRemoveButton}
                        pendingLabel={co.batchSaving}
                        variant="danger"
                        reason={{
                          label: co.batchRemoveReason,
                          hint: co.batchRemoveReasonHint,
                        }}
                      />
                    </div>
                  </details>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canChange && active ? (
        options.length === 0 ? (
          <Alert variant="info">{co.batchesNoOptions}</Alert>
        ) : (
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
              {co.batchAdd}
            </summary>
            <div className="pt-2">
              <BatchChoiceForm
                action={assignBatchAction}
                enrollmentId={enrollmentId}
                batches={options}
                chosen={chosen}
              />
            </div>
          </details>
        )
      ) : canChange && !active ? (
        <p className="text-sm text-ink-muted">{co.batchesInactive}</p>
      ) : null}
      {earlier.length > 0 ? (
        <details>
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
            {co.batchEarlier} ({earlier.length})
          </summary>
          <ul className="flex flex-col gap-1 pt-2 text-sm">
            {earlier.map((assignment) => (
              <li key={assignment.id}>
                {assignment.batchName} · {assignment.courseName}:{" "}
                {formatDate(assignment.assignedAt, timeZone)} →{" "}
                {assignment.endedAt
                  ? formatDate(assignment.endedAt, timeZone)
                  : ""}{" "}
                (
                {assignment.endReason === "moved"
                  ? co.batchEndedMoved
                  : co.batchEndedRemoved}
                )
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
