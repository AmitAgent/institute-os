import type { Metadata } from "next";
import Link from "next/link";
import { PageHeading } from "@/components/public/parts";
import { messages } from "@/lib/messages";

const m = messages.admissions;

export const metadata: Metadata = { title: m.pageTitle };

export default function AdmissionsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeading title={m.pageTitle} intro={m.pageIntro} />
      <Link
        href="/admissions/enquiry"
        className="inline-flex min-h-12 items-center self-start rounded-md bg-[var(--brand-primary)] px-6 font-semibold text-[var(--brand-on-primary)] shadow-sm hover:opacity-90"
      >
        {m.startEnquiry}
      </Link>
    </div>
  );
}
