import Link from "next/link";
import { messages } from "@/lib/messages";
import type { Role } from "@/lib/navigation";

/** Links to the other portals this person is allowed to open. Renders nothing when there are none. */
export function PortalSwitcher({
  portals,
}: {
  portals: { role: Role; href: string }[];
}) {
  if (portals.length === 0) return null;
  return (
    <nav
      aria-label={messages.portalSwitcher.label}
      className="border-b border-slate-200 bg-slate-50 px-4 py-1 text-sm"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4">
        <span>{messages.portalSwitcher.label}:</span>
        <ul className="flex flex-wrap gap-3">
          {portals.map(({ role, href }) => (
            <li key={role}>
              <Link
                href={href}
                className="inline-flex min-h-11 items-center underline"
              >
                {messages.experiences[role]}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
