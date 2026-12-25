import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { messages } from "@/lib/messages";
import { isSuperAdminRequest } from "@/modules/super-admin/host";

export const metadata: Metadata = {
  title: messages.superAdmin.title,
  robots: { index: false, follow: false },
};

/** The provider's own site (Phase 80, ADR-0092): exists only on SUPER_ADMIN_HOST. Each page checks the session itself. */
export default async function SuperLayout({
  children,
}: {
  children: ReactNode;
}) {
  if (!(await isSuperAdminRequest())) notFound();
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 p-4">{children}</div>
  );
}
