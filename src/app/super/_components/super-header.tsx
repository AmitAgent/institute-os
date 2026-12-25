import Link from "next/link";
import { messages } from "@/lib/messages";
import { isPartnerEmail } from "@/modules/super-admin/partners";
import { ProviderSignOut } from "@/components/super/provider-auth";

const m = messages.superAdmin;

export async function SuperHeader({ email }: { email: string }) {
  const finance = await isPartnerEmail(email);
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-300 pb-3">
      <strong>{m.title}</strong>
      <nav aria-label={messages.menuLabel} className="flex flex-wrap gap-x-4">
        {(
          [
            ["/super", m.nav.institutes],
            ["/super/support", m.nav.support],
            ["/super/activity", m.nav.activity],
            ...(finance ? [["/super/finance", m.nav.finance] as const] : []),
          ] as const
        ).map(([href, label]) => (
          <Link
            key={href}
            href={href}
            className="inline-flex min-h-11 items-center underline"
          >
            {label}
          </Link>
        ))}
      </nav>
      <span className="ml-auto text-sm text-slate-700">{email}</span>
      <ProviderSignOut />
    </header>
  );
}
