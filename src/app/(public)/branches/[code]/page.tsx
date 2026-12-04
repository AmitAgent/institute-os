import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AdmissionsPrompt,
  ContactList,
  PageHeading,
} from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicSite } from "@/modules/public-site/current";
import { findPublicBranch } from "@/modules/public-site/public-queries";

const m = messages.public;

type Params = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { code } = await params;
  const branch = findPublicBranch(await loadPublicSite(), code);
  return branch ? { title: branch.name } : {};
}

export default async function BranchPage({ params }: Params) {
  const { code } = await params;
  const branch = findPublicBranch(await loadPublicSite(), code);
  if (!branch) notFound();
  return (
    <div className="flex flex-col gap-8">
      <Link
        href="/branches"
        className="inline-flex min-h-11 items-center underline"
      >
        {m.backToBranches}
      </Link>
      <PageHeading title={branch.name} />
      <ContactList
        phone={branch.phone}
        email={branch.email}
        address={branch.address}
      />
      <section
        aria-labelledby="branch-programs-heading"
        className="flex flex-col gap-2"
      >
        <h2
          id="branch-programs-heading"
          className="text-xl font-semibold text-slate-950"
        >
          {m.offersPrograms}
        </h2>
        {branch.programs.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {branch.programs.map((program) => (
              <li key={program.code}>
                <Link
                  href={`/programs/${program.code}`}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {program.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-800">{m.noProgramsYet}</p>
        )}
      </section>
      <AdmissionsPrompt />
    </div>
  );
}
