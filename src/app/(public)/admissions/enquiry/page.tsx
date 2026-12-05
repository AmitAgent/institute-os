import type { Metadata } from "next";
import { EnquiryForm } from "@/components/admissions/enquiry-form";
import { PageHeading } from "@/components/public/parts";
import { messages } from "@/lib/messages";
import { buildConsentNotice } from "@/modules/admissions/consent";
import { loadPublicSite } from "@/modules/public-site/current";
import { requireTenant } from "@/modules/tenancy/current";
import { submitEnquiryAction } from "./actions";

const m = messages.admissions;

export const metadata: Metadata = { title: m.enquiryTitle };

/** The choices are the branches and programs the public website already lists, by code, and nothing more. */
export default async function EnquiryPage() {
  const [tenant, site] = await Promise.all([requireTenant(), loadPublicSite()]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeading title={m.enquiryTitle} intro={m.enquiryIntro} />
      <EnquiryForm
        action={submitEnquiryAction}
        programs={site.programs.map((p) => ({ code: p.code, name: p.name }))}
        branches={site.branches.map((b) => ({ code: b.code, name: b.name }))}
        consentNotice={buildConsentNotice(tenant.name)}
      />
    </div>
  );
}
