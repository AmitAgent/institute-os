import Link from "next/link";
import { messages } from "@/lib/messages";
import { isPartnerEmail } from "@/modules/super-admin/partners";
import { ProviderSignOut } from "@/components/super/provider-auth";

const m = messages.superAdmin;

export async function SuperHeader({ email }: { email: string }) {
  const finance = await isPartnerEmail(email);
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-card border border-t-4 border-line border-t-brand bg-surface px-4 py-2 shadow-card">
      <strong className="font-heading text-lg">{m.title}</strong>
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
            className="inline-flex min-h-11 items-center font-medium text-ink underline-offset-4 hover:text-brand hover:underline"
          >
            {label}
          </Link>
        ))}
      </nav>
      <span className="ml-auto text-sm text-ink-muted">{email}</span>
      <ProviderSignOut />
    </header>
  );
}
