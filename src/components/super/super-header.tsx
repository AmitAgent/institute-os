import Link from "next/link";
import { messages } from "@/lib/messages";
import { ProviderSignOut } from "./provider-auth";

const m = messages.superAdmin;

export function SuperHeader({ email }: { email: string }) {
  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-300 pb-3">
      <strong>{m.title}</strong>
      <nav aria-label={messages.menuLabel} className="flex gap-4">
        <Link
          href="/super"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.nav.institutes}
        </Link>
        <Link
          href="/super/activity"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.nav.activity}
        </Link>
      </nav>
      <span className="ml-auto text-sm text-slate-700">{email}</span>
      <ProviderSignOut />
    </header>
  );
}
