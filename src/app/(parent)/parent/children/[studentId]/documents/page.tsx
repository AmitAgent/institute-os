import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { myChildDocuments } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.documents;

/** A guardian's own child's certificates and current ID card (Phase 75). */
export default async function ChildDocumentsPage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const docs = await myChildDocuments(getDb(), access, studentId);
  if (!docs) notFound();
  const base = `/parent/children/${studentId}/documents`;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/parent/children/${studentId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {docs.child}
      </Link>
      <h1 className="text-2xl font-semibold">{m.familyTitle}</h1>
      {docs.certificates.length === 0 && !docs.card ? (
        <p>{m.familyNone}</p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {docs.certificates.map((c) => (
          <li key={c.id}>
            <a
              href={`${base}/${c.id}?type=certificate`}
              className="inline-flex min-h-11 items-center underline"
            >
              {c.title} · {c.issuedOn}
            </a>
          </li>
        ))}
        {docs.card ? (
          <li>
            <a
              href={`${base}/${docs.card.id}?type=id_card`}
              className="inline-flex min-h-11 items-center underline"
            >
              {m.familyCard.replace("{date}", docs.card.validUntil)}
            </a>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
