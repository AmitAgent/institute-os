import type { Metadata } from "next";
import {
  AdmissionsPrompt,
  CardGrid,
  EmptyNote,
  PageHeading,
  ProgramCard,
} from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicSite } from "@/modules/public-site/current";

const m = messages.public;

export const metadata: Metadata = { title: m.programsTitle };

export default async function ProgramsPage() {
  const site = await loadPublicSite();
  return (
    <div className="flex flex-col gap-8">
      <PageHeading title={m.programsTitle} intro={m.programsIntro} />
      {site.programs.length > 0 ? (
        <CardGrid>
          {site.programs.map((program) => (
            <ProgramCard key={program.code} program={program} />
          ))}
        </CardGrid>
      ) : (
        <EmptyNote>{m.programsEmpty}</EmptyNote>
      )}
      <AdmissionsPrompt />
    </div>
  );
}
