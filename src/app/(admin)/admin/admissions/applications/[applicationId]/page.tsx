import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ApplicationForm } from "@/components/admissions/application-form";
import { ApplicationStatusBadge } from "@/components/admissions/application-status-badge";
import { StepForm } from "@/components/admissions/step-form";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  DOCUMENT_TYPE_LABELS,
  REVIEW_LABELS,
  documentStatusOptions,
  outstandingDocuments,
} from "@/modules/admissions/application-format";
import { findPossibleDuplicates } from "@/modules/admissions/application-duplicates";
import { listDocuments } from "@/modules/admissions/application-documents";
import { ApplicationNotFoundError } from "@/modules/admissions/application-errors";
import {
  getApplication,
  listSelectableBranchPrograms,
} from "@/modules/admissions/applications";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import { formatDate, formatDateOfBirth } from "@/modules/students/format";
import {
  activateAction,
  approveAction,
  confirmNewAction,
  documentAction,
  linkExistingAction,
  rejectAction,
  selectProgramAction,
  submitAction,
  updateDetailsAction,
  withdrawAction,
} from "../actions";

const m = messages.applications;
const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default async function ApplicationPage({
  params,
}: {
  params: Promise<{ applicationId: string }>;
}) {
  const access = await requirePermission("admissions.read");
  const tenant = await requireTenant();
  const { applicationId } = await params;
  const db = getDb();
  let application;
  try {
    application = await getApplication(db, access, applicationId);
  } catch (error) {
    // Missing, another institute's, or outside this person's branches: all the same answer.
    if (error instanceof ApplicationNotFoundError) notFound();
    throw error;
  }
  const canManage = can(access, "admissions.manage");
  const canApprove = can(access, "admissions.approve");
  const canActivate = can(access, "enrollments.manage");
  const canSeeStudents = can(access, "students.read");
  const status = application.status;
  const inProgress = status === "in_progress";
  const live =
    status === "in_progress" ||
    status === "pending_approval" ||
    status === "approved";
  const zone = tenant.settings.timezone;
  const id = application.id;

  const documents = await listDocuments(db, access, id);
  const outstanding = outstandingDocuments(documents);
  const pairs =
    canManage && inProgress
      ? await listSelectableBranchPrograms(db, access)
      : [];
  const duplicates =
    inProgress && canSeeStudents
      ? await findPossibleDuplicates(db, access, id)
      : [];
  const place =
    [application.programName, application.branchName]
      .filter(Boolean)
      .join(" · ") || m.notChosen;

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        back={{ href: "/admin/admissions/applications", label: m.back }}
        title={application.applicantName}
        badge={<ApplicationStatusBadge status={status} />}
      />

      <section
        aria-labelledby="details-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="details-heading" className="text-lg font-semibold">
          {m.detailsHeading}
        </h2>
        {canManage && inProgress ? (
          <ApplicationForm
            action={updateDetailsAction}
            applicationId={id}
            values={{
              applicantName: application.applicantName,
              dateOfBirth: application.dateOfBirth ?? "",
              guardianName: application.guardianName,
              guardianPhone: application.guardianPhone,
            }}
          />
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-medium">{m.childName}</dt>
              <dd>{application.applicantName}</dd>
              <dt className="font-medium">{m.dateOfBirth}</dt>
              <dd>{formatDateOfBirth(application.dateOfBirth)}</dd>
              <dt className="font-medium">{m.guardianName}</dt>
              <dd>{application.guardianName}</dd>
              <dt className="font-medium">{m.guardianPhone}</dt>
              <dd>
                <a
                  href={telHref(application.guardianPhone)}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {application.guardianPhone}
                </a>
              </dd>
            </dl>
            {!inProgress ? (
              <Alert variant="info">{m.detailsLocked}</Alert>
            ) : null}
          </>
        )}
        {application.enquiryId ? (
          <Link
            href={`/admin/admissions/${application.enquiryId}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.openEnquiry}
          </Link>
        ) : null}
      </section>

      <section
        aria-labelledby="place-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="place-heading" className="text-lg font-semibold">
          {m.placeHeading}
        </h2>
        <p>{place}</p>
        {canManage && inProgress ? (
          pairs.length === 0 ? (
            <Alert variant="info">{m.noPlaces}</Alert>
          ) : (
            <StepForm
              action={selectProgramAction}
              hidden={{ applicationId: id }}
              submitLabel={m.savePlace}
              pendingLabel={m.savingPlace}
              hint={m.placeIntro}
              choice={{
                name: "branchProgramId",
                label: m.placeLabel,
                placeholder: m.placeChoose,
                value: application.branchProgramId ?? "",
                options: pairs.map((pair) => ({
                  value: pair.id,
                  label: `${pair.programName} · ${pair.branchName}`,
                })),
              }}
            />
          )
        ) : null}
      </section>

      <section
        aria-labelledby="duplicates-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="duplicates-heading" className="text-lg font-semibold">
          {m.duplicatesHeading}
        </h2>
        <p>
          <span className="font-medium">
            {REVIEW_LABELS[application.duplicateReviewStatus]}
          </span>
          {application.studentId && canSeeStudents ? (
            <>
              {" · "}
              <Link
                href={`/admin/students/${application.studentId}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {m.viewStudent}
              </Link>
            </>
          ) : null}
        </p>
        {inProgress ? (
          !canSeeStudents ? (
            <Alert variant="info">{m.duplicatesNeedPermission}</Alert>
          ) : (
            <>
              <p className="text-ink-muted">{m.duplicatesIntro}</p>
              {duplicates.length === 0 ? <p>{m.duplicatesNone}</p> : null}
              <ul className="flex flex-col gap-3">
                {duplicates.map((match) => (
                  <li
                    key={match.studentId}
                    className="flex flex-col gap-2 rounded-control border border-line p-4 bg-surface"
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-lg font-medium">
                        {match.fullName}
                      </span>
                      <span className="text-sm">
                        {formatDateOfBirth(match.dateOfBirth)} ·{" "}
                        {match.sameDateOfBirth ? m.sameDob : m.differentDob}
                      </span>
                    </div>
                    <p className="text-sm">
                      {m.admissionNumberLabel}:{" "}
                      {match.admissionNumber ??
                        messages.enrollments.noAdmissionNumber}
                    </p>
                    <p className="text-sm">
                      {match.enrollments.length === 0
                        ? m.noEnrollmentsYet
                        : match.enrollments
                            .map((e) => `${e.programName} · ${e.branchName}`)
                            .join(", ")}
                    </p>
                    <Link
                      href={`/admin/students/${match.studentId}`}
                      className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                    >
                      {m.viewStudent}
                    </Link>
                    {canManage ? (
                      <StepForm
                        action={linkExistingAction}
                        hidden={{
                          applicationId: id,
                          studentId: match.studentId,
                        }}
                        submitLabel={m.linkThis}
                        pendingLabel={m.linkingThis}
                        variant="secondary"
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
              {canManage ? (
                <StepForm
                  action={confirmNewAction}
                  hidden={{ applicationId: id }}
                  submitLabel={m.confirmNew}
                  pendingLabel={m.confirmingNew}
                  variant="secondary"
                />
              ) : null}
            </>
          )
        ) : (
          <p className="text-sm text-ink-muted">{m.reviewLocked}</p>
        )}
      </section>

      <section
        aria-labelledby="documents-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="documents-heading" className="text-lg font-semibold">
          {m.documentsHeading}
        </h2>
        <p className="text-ink-muted">{m.documentsIntro}</p>
        {outstanding > 0 && live ? (
          <p className="text-sm font-medium">
            {m.documentsOutstanding.replace("{n}", String(outstanding))}
          </p>
        ) : null}
        <ul className="flex flex-col gap-3">
          {documents.map((document) => (
            <li
              key={document.documentType}
              className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
            >
              <span className="font-medium">
                {DOCUMENT_TYPE_LABELS[document.documentType]}
              </span>
              {canManage && live ? (
                <StepForm
                  action={documentAction}
                  hidden={{
                    applicationId: id,
                    documentType: document.documentType,
                  }}
                  submitLabel={m.saveDocument}
                  pendingLabel={m.savingDocument}
                  variant="secondary"
                  choice={{
                    name: "status",
                    label: m.colStatus,
                    value: document.status,
                    options: documentStatusOptions,
                  }}
                />
              ) : (
                <span>
                  {
                    documentStatusOptions.find(
                      (o) => o.value === document.status,
                    )?.label
                  }
                  {document.verifiedAt
                    ? ` · ${formatDate(document.verifiedAt, zone)}`
                    : ""}
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="steps-heading"
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="steps-heading" className="text-lg font-semibold">
          {m.stepsHeading}
        </h2>
        {status === "in_progress" ? (
          canManage ? (
            <StepForm
              action={submitAction}
              hidden={{ applicationId: id }}
              submitLabel={m.submit}
              pendingLabel={m.submitting}
              hint={m.submitHint}
            />
          ) : (
            <Alert variant="info">{m.needManage}</Alert>
          )
        ) : null}
        {status === "pending_approval" ? (
          canApprove ? (
            <>
              <StepForm
                action={approveAction}
                hidden={{ applicationId: id }}
                submitLabel={m.approve}
                pendingLabel={m.approving}
              />
              <StepForm
                action={rejectAction}
                hidden={{ applicationId: id }}
                submitLabel={m.reject}
                pendingLabel={m.rejecting}
                variant="danger"
                reason={{ label: m.reason, hint: m.reasonHint }}
              />
            </>
          ) : (
            <Alert variant="info">{m.waitingForApproval}</Alert>
          )
        ) : null}
        {status === "approved" ? (
          canActivate ? (
            <StepForm
              action={activateAction}
              hidden={{ applicationId: id }}
              submitLabel={m.activate}
              pendingLabel={m.activating}
              hint={m.activateHint}
            />
          ) : (
            <Alert variant="info">
              {m.stepNeedsPermission.replace(
                "{permission}",
                "enrollments.manage",
              )}
            </Alert>
          )
        ) : null}
        {status === "enrolled" ? (
          <>
            <Alert variant="success">{m.enrolledNote}</Alert>
            {application.studentId && canSeeStudents ? (
              <Link
                href={`/admin/students/${application.studentId}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {m.openNewStudent}
              </Link>
            ) : null}
          </>
        ) : null}
        {status === "rejected" || status === "withdrawn" ? (
          <Alert variant="info">
            {m.closedNote}
            {application.decisionReason
              ? ` ${m.decisionReasonLabel}: ${application.decisionReason}`
              : ""}
          </Alert>
        ) : null}
        {canManage && live ? (
          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand underline underline-offset-4">
              {m.withdraw}
            </summary>
            <div className="pt-2">
              <StepForm
                action={withdrawAction}
                hidden={{ applicationId: id }}
                submitLabel={m.withdraw}
                pendingLabel={m.withdrawing}
                variant="danger"
                reason={{ label: m.reason, hint: m.reasonHint }}
              />
            </div>
          </details>
        ) : null}
      </section>
    </div>
  );
}
