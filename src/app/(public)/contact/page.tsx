import type { Metadata } from "next";
import {
  AdmissionsPrompt,
  EmptyNote,
  InstituteContact,
  PageHeading,
} from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { loadPublicSite } from "@/modules/public-site/current";

const m = messages.public;

export const metadata: Metadata = { title: m.contactTitle };

export default async function ContactPage() {
  const site = await loadPublicSite();
  return (
    <div className="flex flex-col gap-8">
      <PageHeading title={m.contactTitle} />
      {site.contact ? (
        <InstituteContact contact={site.contact} />
      ) : (
        <EmptyNote>{m.contactEmpty}</EmptyNote>
      )}
      <AdmissionsPrompt />
    </div>
  );
}
