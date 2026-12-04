import type { Metadata } from "next";
import {
  AdmissionsPrompt,
  BranchCard,
  CardGrid,
  EmptyNote,
  PageHeading,
} from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicSite } from "@/modules/public-site/current";

const m = messages.public;

export const metadata: Metadata = { title: m.branchesTitle };

export default async function BranchesPage() {
  const site = await loadPublicSite();
  return (
    <div className="flex flex-col gap-8">
      <PageHeading title={m.branchesTitle} intro={m.branchesIntro} />
      {site.branches.length > 0 ? (
        <CardGrid>
          {site.branches.map((branch) => (
            <BranchCard key={branch.code} branch={branch} />
          ))}
        </CardGrid>
      ) : (
        <EmptyNote>{m.branchesEmpty}</EmptyNote>
      )}
      <AdmissionsPrompt />
    </div>
  );
}
