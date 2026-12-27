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
      className="border-y border-line py-1"
    >
      <p className="px-2 pt-1 text-xs text-ink-muted">
        {messages.portalSwitcher.label}
      </p>
      <ul>
        {portals.map(({ role, href }) => (
          <li key={role}>
            <Link
              href={href}
              className="flex min-h-11 items-center rounded-control px-2 hover:bg-sunken"
            >
              {messages.experiences[role]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
