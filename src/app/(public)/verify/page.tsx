import { buttonClass } from "@/components/ui/button";
import type { Metadata } from "next";
import { PageHeading } from "@/components/public/parts";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { verifyDocument } from "@/modules/students/certificates";
import { requireTenant } from "@/modules/tenancy/current";

const m = messages.documents;

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: m.verifyTitle,
  robots: { index: false },
};

/**
 * Public check of a certificate or ID card by its code (Phase 75, ADR-0080). The institute comes from the host; only
 * the institute, the kind, the dates, the initials and validity are shown.
 */
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  const tenant = await requireTenant();
  const result = code ? await verifyDocument(getDb(), tenant.id, code) : null;
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeading title={m.verifyTitle} intro={m.verifyIntro} />
      <form className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          {m.code}
          <input
            name="code"
            required
            defaultValue={code ?? ""}
            maxLength={12}
            autoComplete="off"
            className="min-h-11 rounded-control border border-line-strong px-2 uppercase bg-surface"
          />
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {m.check}
        </button>
      </form>
      {code ? (
        result ? (
          <dl className="grid grid-cols-1 gap-2 rounded-control border border-line p-4 sm:grid-cols-2 bg-surface">
            <dt className="font-medium">
              {result.document === "certificate" ? m.certificate : m.idCard}
            </dt>
            <dd
              className={
                result.valid
                  ? "font-semibold text-success"
                  : "font-semibold text-danger"
              }
            >
              {result.valid ? m.valid : m.notValid}
            </dd>
            {result.kind ? (
              <>
                <dt className="font-medium">{result.title}</dt>
                <dd>{m.kinds[result.kind]}</dd>
              </>
            ) : null}
            <dt className="font-medium">{m.issuedTo}</dt>
            <dd>{result.initials}</dd>
            <dt className="font-medium">{m.issuedOn}</dt>
            <dd>{result.issuedOn}</dd>
            {result.validUntil ? (
              <>
                <dt className="font-medium">{m.validUntil}</dt>
                <dd>{result.validUntil}</dd>
              </>
            ) : null}
            <dt className="font-medium">{result.institute}</dt>
            <dd />
          </dl>
        ) : (
          <p role="status">{m.notFound}</p>
        )
      ) : null}
    </div>
  );
}
