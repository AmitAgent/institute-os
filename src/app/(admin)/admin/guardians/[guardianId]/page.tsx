import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GuardianForm } from "@/components/students/guardian-form";
import {
  LinkStatusBadge,
  linkStatusKind,
} from "@/components/students/link-status";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { GuardianNotFoundError } from "@/modules/students/errors";
import { RELATIONSHIP_LABELS } from "@/modules/students/format";
import { getGuardian } from "@/modules/students/guardians";
import { listLinksForGuardian } from "@/modules/students/links";
import {
  createPortalAccessAction,
  revokePortalAccessAction,
  updateGuardianAction,
} from "../actions";
import {
  CreatePortalAccessForm,
  RevokePortalAccessForm,
} from "@/components/students/portal-access-forms";
import { getGuardianPortalAccess } from "@/modules/students/portal-access";
import { getEnv } from "@/lib/env";
import { OptOutForm } from "@/components/messages/message-forms";
import { listOptOuts } from "@/modules/notifications/settings";
import { recordOptOutAction } from "../../messages/actions";

const m = messages.students;

const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export default async function GuardianDetailPage({
  params,
}: {
  params: Promise<{ guardianId: string }>;
}) {
  const access = await requirePermission("guardians.read");
  const { guardianId } = await params;
  let guardian;
  try {
    guardian = await getGuardian(getDb(), access, guardianId);
  } catch (error) {
    if (error instanceof GuardianNotFoundError) notFound();
    throw error;
  }
  const canEdit = can(access, "guardians.manage") && hasAllBranches(access);
  const canSeeStudents = can(access, "students.read");
  const canPortal = can(access, "guardians.portal") && hasAllBranches(access);
  const portal = canPortal
    ? await getGuardianPortalAccess(getDb(), access, guardian.id)
    : null;
  const devMailOnly = !["local", "test"].includes(getEnv().APP_ENV);
  // Phase 26A: opt-outs, for those who may see them; recording one needs messages.manage.
  const optOuts = can(access, "messages.read")
    ? (await listOptOuts(getDb(), access, guardian.id)).filter(
        (o) => !o.withdrawnAt,
      )
    : null;
  const canOptOut = can(access, "messages.manage");
  const links = canSeeStudents
    ? await listLinksForGuardian(getDb(), access, guardian.id)
    : [];

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        back={{ href: "/admin/guardians", label: m.backToGuardians }}
        title={guardian.fullName}
      />
      <Link
        href={`/admin/requests/family/${guardian.id}`}
        className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
      >
        {messages.familyDesk.familyHistory}
      </Link>

      <section
        aria-labelledby="details-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="details-heading" className="text-lg font-semibold">
          {m.guardianDetailsHeading}
        </h2>
        {canEdit ? (
          <GuardianForm
            action={updateGuardianAction}
            guardianId={guardian.id}
            fullName={guardian.fullName}
            phone={guardian.phone}
            email={guardian.email ?? ""}
          />
        ) : (
          <>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-medium">{m.colName}</dt>
              <dd>{guardian.fullName}</dd>
              <dt className="font-medium">{m.colPhone}</dt>
              <dd>
                <a
                  href={telHref(guardian.phone)}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {guardian.phone}
                </a>
              </dd>
              {guardian.email ? (
                <>
                  <dt className="font-medium">{m.colEmail}</dt>
                  <dd className="break-words">{guardian.email}</dd>
                </>
              ) : null}
            </dl>
            <Alert variant="info">{m.guardianReadOnly}</Alert>
          </>
        )}
      </section>

      {portal ? (
        <section
          aria-labelledby="portal-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="portal-heading" className="text-lg font-semibold">
            {m.portalHeading}
          </h2>
          {portal.status === "active" ? (
            <>
              <p>{m.portalActive.replace("{email}", portal.email)}</p>
              <RevokePortalAccessForm
                action={revokePortalAccessAction}
                guardianId={guardian.id}
              />
            </>
          ) : portal.mayCreate ? (
            <>
              <p>{m.portalNone}</p>
              {devMailOnly ? (
                <Alert variant="warning">{m.portalNoMailer}</Alert>
              ) : null}
              <CreatePortalAccessForm
                action={createPortalAccessAction}
                guardianId={guardian.id}
                email={guardian.email ?? ""}
              />
            </>
          ) : (
            <Alert variant="info">{m.portalNeedsVerifiedLink}</Alert>
          )}
        </section>
      ) : null}

      <section
        aria-labelledby="students-heading"
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 id="students-heading" className="text-lg font-semibold">
          {m.studentsOfGuardianHeading}
        </h2>
        {!canSeeStudents ? (
          <Alert variant="info">{m.studentsNeedPermission}</Alert>
        ) : (
          <Table
            caption={m.studentsOfGuardianHeading}
            headers={[m.colName, m.relationship, ""]}
            emptyTitle={m.noStudentsLinked}
            rows={links.map((link) => [
              <span key="n" className="font-medium">
                {link.studentName}
              </span>,
              <span key="r" className="flex flex-wrap items-center gap-2">
                {RELATIONSHIP_LABELS[link.relationshipType]}
                <LinkStatusBadge kind={linkStatusKind(link)} />
              </span>,
              <Link
                key="o"
                href={`/admin/students/${link.studentId}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {m.open}
                <span className="sr-only"> {link.studentName}</span>
              </Link>,
            ])}
          />
        )}
      </section>

      {optOuts ? (
        <section
          aria-labelledby="guardian-messages-heading"
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 id="guardian-messages-heading" className="text-lg font-semibold">
            {messages.messageCentre.guardianHeading}
          </h2>
          {optOuts.length > 0 ? (
            <ul className="flex flex-col gap-1">
              {optOuts.map((o) => (
                <li key={o.id}>
                  <Alert variant="warning">
                    {messages.messageCentre.optOutsHeading}:{" "}
                    {o.channel === "all"
                      ? messages.messageCentre.allChannels
                      : messages.messageCentre.channels[o.channel]}
                  </Alert>
                </li>
              ))}
            </ul>
          ) : null}
          {canOptOut ? (
            <>
              <p className="text-sm text-ink-muted">
                {messages.messageCentre.guardianIntro}
              </p>
              <OptOutForm
                action={recordOptOutAction}
                guardianId={guardian.id}
              />
            </>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
