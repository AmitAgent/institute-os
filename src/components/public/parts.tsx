import { cardClass } from "@/components/ui/card";
import Link from "next/link";
import { messages } from "@/lib/messages";
import type {
  PublicAddress,
  PublicBranch,
  PublicContact,
  PublicProgram,
} from "@/modules/public-site/types";

const m = messages.public;

export function addressText(address: PublicAddress): string {
  return [address.line, address.city, address.state, address.postalCode]
    .filter(Boolean)
    .join(", ");
}

/** A phone number reduced to what a `tel:` link accepts. */
const telHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export function PageHeading({
  title,
  intro,
}: {
  title: string;
  intro?: string | null;
}) {
  return (
    <header className="flex max-w-3xl flex-col gap-2">
      <h1 className="text-3xl font-bold tracking-tight text-ink">{title}</h1>
      {intro ? <p className="text-lg text-ink-muted">{intro}</p> : null}
    </header>
  );
}

export function EmptyNote({ children }: { children: string }) {
  return (
    <p className="max-w-2xl rounded-card border border-line bg-sunken p-card text-ink">
      {children}
    </p>
  );
}

/** Blank lines start a new paragraph. Rendered as text, never as HTML. */
export function Paragraphs({ text }: { text: string }) {
  const parts = text
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  return (
    <div className="flex max-w-3xl flex-col gap-4 text-lg leading-relaxed text-ink">
      {parts.map((part, index) => (
        <p key={index} className="whitespace-pre-line">
          {part}
        </p>
      ))}
    </div>
  );
}

export function ContactList({
  phone,
  email,
  address,
}: {
  phone: string | null;
  email: string | null;
  address?: PublicAddress | null;
}) {
  const place = address ? addressText(address) : "";
  if (!phone && !email && !place) return null;
  return (
    <dl className="flex flex-col gap-2 text-ink">
      {phone ? (
        <div className="flex flex-wrap items-center gap-2">
          <dt className="font-medium">{m.phoneLabel}:</dt>
          <dd>
            <a
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              href={telHref(phone)}
            >
              {phone}
            </a>
          </dd>
        </div>
      ) : null}
      {email ? (
        <div className="flex flex-wrap items-center gap-2">
          <dt className="font-medium">{m.emailLabel}:</dt>
          <dd>
            <a
              className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              href={`mailto:${email}`}
            >
              {email}
            </a>
          </dd>
        </div>
      ) : null}
      {place ? (
        <div className="flex flex-wrap gap-2">
          <dt className="font-medium">{m.addressLabel}:</dt>
          <dd>{place}</dd>
        </div>
      ) : null}
    </dl>
  );
}

export function InstituteContact({ contact }: { contact: PublicContact }) {
  return (
    <ContactList
      phone={contact.phone}
      email={contact.email}
      address={contact.address}
    />
  );
}

const box = `flex flex-col gap-2 ${cardClass}`;

export function ProgramCard({ program }: { program: PublicProgram }) {
  return (
    <article className={box}>
      <h3 className="text-xl font-semibold text-ink">
        <Link
          href={`/programs/${program.code}`}
          className="underline-offset-2 hover:underline"
        >
          {program.name}
        </Link>
      </h3>
      <p className="text-sm text-ink-muted">
        {program.academicModel === "coaching" ? m.modelCoaching : m.modelSchool}
      </p>
      {program.summary ? <p className="text-ink">{program.summary}</p> : null}
      {program.branches.length > 0 ? (
        <p className="text-sm text-ink">
          {m.offeredAt}: {program.branches.map((b) => b.name).join(", ")}
        </p>
      ) : null}
    </article>
  );
}

export function BranchCard({ branch }: { branch: PublicBranch }) {
  const place = addressText(branch.address);
  return (
    <article className={box}>
      <h3 className="text-xl font-semibold text-ink">
        <Link
          href={`/branches/${branch.code}`}
          className="underline-offset-2 hover:underline"
        >
          {branch.name}
        </Link>
      </h3>
      {place ? <p className="text-ink">{place}</p> : null}
      {branch.programs.length > 0 ? (
        <p className="text-sm text-ink">
          {m.offersPrograms}: {branch.programs.map((p) => p.name).join(", ")}
        </p>
      ) : null}
    </article>
  );
}

export function CardGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}

export function AdmissionsPrompt() {
  return (
    <aside className="flex flex-col items-start gap-3 rounded-card border border-line bg-sunken p-card">
      <p className="text-lg font-medium text-ink">{m.admissionsPrompt}</p>
      <Link
        href="/admissions"
        className="inline-flex min-h-12 items-center rounded-control bg-brand px-6 font-semibold text-on-brand shadow-sm hover:opacity-90"
      >
        {m.admissionsCta}
      </Link>
    </aside>
  );
}
