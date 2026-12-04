import type { Metadata } from "next";
import {
  AdmissionsPrompt,
  EmptyNote,
  PageHeading,
  Paragraphs,
} from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicSite } from "@/modules/public-site/current";

const m = messages.public;

export async function generateMetadata(): Promise<Metadata> {
  const site = await loadPublicSite();
  return {
    title: m.aboutTitle,
    ...(site.intro ? { description: site.intro } : {}),
  };
}

export default async function AboutPage() {
  const site = await loadPublicSite();
  return (
    <div className="flex flex-col gap-8">
      <PageHeading title={m.aboutTitle} intro={site.intro} />
      {site.about ? (
        <Paragraphs text={site.about} />
      ) : (
        <EmptyNote>{m.aboutEmpty}</EmptyNote>
      )}
      <AdmissionsPrompt />
    </div>
  );
}
