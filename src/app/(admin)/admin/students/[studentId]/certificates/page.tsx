import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { CERTIFICATE_KINDS } from "@/lib/db/schema/certificates";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import {
  CERTIFICATES_FLAG,
  getStudentDocuments,
} from "@/modules/students/certificates";
import {
  issueCertificateAction,
  issueIdCardAction,
  revokeCertificateAction,
  revokeIdCardAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.documents;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";
const button = buttonClass("secondary", "self-start");

/** A student's certificates and ID cards (Phase 75, ADR-0080). */
export default async function StudentDocumentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ outcome?: string; kind?: string }>;
}) {
  const access = await requirePermission("certificates.manage");
  const db = getDb();
  const { studentId } = await params;
  const { outcome, kind: asked } = await searchParams;
  if (!(await isFeatureEnabled(db, access.tenantId, CERTIFICATES_FLAG)))
    return <Alert variant="info">{m.off}</Alert>;
  const docs = await getStudentDocuments(db, access, studentId);
  if (!docs) notFound();
  const kind = CERTIFICATE_KINDS.find((k) => k === asked) ?? "bonafide";
  const start = docs.defaults[kind];
  const base = `/admin/students/${studentId}/certificates`;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: `/admin/students/${studentId}`,
          label: docs.student.fullName,
        }}
        title={m.title}
      />
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}

      <section aria-labelledby="certs" className="flex flex-col gap-3">
        <h2 id="certs" className="text-lg font-semibold">
          {m.certificatesTitle}
        </h2>
        {docs.certificates.length === 0 ? (
          <p>{m.certificatesNone}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {docs.certificates.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
              >
                <p>
                  {c.title} · {m.kinds[c.kind]} · {c.serial} · {c.issuedOn}
                </p>
                {c.revokedReason ? (
                  <p>{m.revoked.replace("{reason}", c.revokedReason)}</p>
                ) : null}
                <a
                  href={`${base}/${c.id}?type=certificate`}
                  className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
                >
                  {m.download}
                </a>
                {c.revokedReason ? null : (
                  <form
                    action={revokeCertificateAction}
                    className="flex flex-wrap items-end gap-3"
                  >
                    <input type="hidden" name="studentId" value={studentId} />
                    <input type="hidden" name="documentId" value={c.id} />
                    <label className="flex flex-col gap-1">
                      {m.reason}
                      <input
                        name="reason"
                        required
                        maxLength={300}
                        className={field}
                      />
                    </label>
                    <button type="submit" className={button}>
                      {m.revoke}
                    </button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
        <h3 className="text-lg font-semibold">{m.issueTitle}</h3>
        <nav aria-label={m.useText} className="flex flex-wrap gap-3">
          {CERTIFICATE_KINDS.map((k) => (
            <Link
              key={k}
              href={`${base}?kind=${k}`}
              aria-current={k === kind ? "true" : undefined}
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4 aria-[current=true]:font-semibold"
            >
              {m.kinds[k]}
            </Link>
          ))}
        </nav>
        <form
          key={kind}
          action={issueCertificateAction}
          className="flex flex-col gap-3"
        >
          <input type="hidden" name="studentId" value={studentId} />
          <input type="hidden" name="kind" value={kind} />
          <label className="flex flex-col gap-1">
            {m.titleField}
            <input
              name="title"
              required
              maxLength={120}
              defaultValue={start.title}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.body}
            <textarea
              name="body"
              required
              maxLength={800}
              rows={4}
              defaultValue={start.body}
              aria-describedby="cert-hint"
              className="rounded-control border border-line-strong p-2 bg-surface"
            />
            <span id="cert-hint" className="text-sm text-ink-muted">
              {m.bodyHint}
            </span>
          </label>
          <button type="submit" className={button}>
            {m.issue}
          </button>
        </form>
      </section>

      <section aria-labelledby="cards" className="flex flex-col gap-3">
        <h2 id="cards" className="text-lg font-semibold">
          {m.cardsTitle}
        </h2>
        {docs.cards.length === 0 ? (
          <p>{m.cardsNone}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {docs.cards.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface"
              >
                <p>
                  {c.cardNumber} · {m.cardStatuses[c.status]} · {c.issuedOn} →{" "}
                  {c.validUntil}
                  {c.endedReason ? ` · ${c.endedReason}` : ""}
                </p>
                <a
                  href={`${base}/${c.id}?type=id_card`}
                  className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
                >
                  {m.download}
                </a>
                {c.status === "active" ? (
                  <form
                    action={revokeIdCardAction}
                    className="flex flex-wrap items-end gap-3"
                  >
                    <input type="hidden" name="studentId" value={studentId} />
                    <input type="hidden" name="documentId" value={c.id} />
                    <label className="flex flex-col gap-1">
                      {m.reason}
                      <input
                        name="reason"
                        required
                        maxLength={300}
                        className={field}
                      />
                    </label>
                    <button type="submit" className={button}>
                      {m.revoke}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {docs.canIssueCard ? (
          <form
            action={issueIdCardAction}
            className="flex flex-wrap items-end gap-3"
          >
            <input type="hidden" name="studentId" value={studentId} />
            <label className="flex flex-col gap-1">
              {m.validUntil}
              <input type="date" name="validUntil" required className={field} />
            </label>
            <button type="submit" className={button}>
              {docs.cards.some((c) => c.status === "active")
                ? m.reissueCard
                : m.issueCard}
            </button>
          </form>
        ) : (
          <p>{m.cardOnlyActive}</p>
        )}
      </section>
    </div>
  );
}
