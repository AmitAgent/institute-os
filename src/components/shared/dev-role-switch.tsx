import Link from "next/link";
import { messages } from "@/lib/messages";
import { ROLES, ROLE_BASE, type Role } from "@/lib/navigation";

// TEMPORARY. Lets us look at all four experiences before real auth exists.
// Never rendered in production builds. Replaced by permissions in Phase 06.
export function DevRoleSwitch({ current }: { current: Role }) {
  if (process.env.NODE_ENV === "production") return null;
  return (
    <div
      role="region"
      aria-label={messages.dev.switchLabel}
      className="border-b border-amber-400 bg-amber-100 px-4 py-2 text-sm text-amber-950"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-1">
        <strong>{messages.dev.label}</strong>
        <span>{messages.dev.note}</span>
        <ul className="flex flex-wrap gap-3">
          {ROLES.map((role) => (
            <li key={role}>
              <Link
                href={ROLE_BASE[role]}
                aria-current={role === current ? "true" : undefined}
                className="inline-flex min-h-11 items-center underline aria-[current=true]:font-bold"
              >
                {messages.experiences[role]}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
