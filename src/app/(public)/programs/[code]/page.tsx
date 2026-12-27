import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdmissionsPrompt, PageHeading } from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicSite } from "@/modules/public-site/current";
import { findPublicProgram } from "@/modules/public-site/public-queries";

const m = messages.public;

type Params = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { code } = await params;
  const program = findPublicProgram(await loadPublicSite(), code);
  if (!program) return {};
  return {
    title: program.name,
    ...(program.summary ? { description: program.summary } : {}),
  };
}

export default async function ProgramPage({ params }: Params) {
  const { code } = await params;
  const program = findPublicProgram(await loadPublicSite(), code);
  // Unlisted, archived, unknown and other institutes' programs are all the same plain 404.
  if (!program) notFound();
  return (
    <div className="flex flex-col gap-8">
      <Link
        href="/programs"
        className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
      >
        {m.backToPrograms}
      </Link>
      <PageHeading
        title={program.name}
        intro={
          program.academicModel === "coaching" ? m.modelCoaching : m.modelSchool
        }
      />
      <p className="max-w-3xl text-lg leading-relaxed text-ink">
        {program.summary ?? m.noSummary}
      </p>
      <section
        aria-labelledby="offered-heading"
        className="flex flex-col gap-2"
      >
        <h2 id="offered-heading" className="text-lg font-semibold text-ink">
          {m.offeredAt}
        </h2>
        {program.branches.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {program.branches.map((branch) => (
              <li key={branch.code}>
                <Link
                  href={`/branches/${branch.code}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {branch.name}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink">{m.noBranchesYet}</p>
        )}
      </section>
      <AdmissionsPrompt />
    </div>
  );
}
