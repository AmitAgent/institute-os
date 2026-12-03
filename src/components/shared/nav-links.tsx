"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import { messages } from "@/lib/messages";
import type { NavItem } from "@/lib/navigation";

export function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label={messages.menuLabel}
      className="border-t border-white/20 bg-white text-slate-900"
    >
      <ul className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2">
        {items.map((item) => {
          const active =
            item.slug === ""
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center border-b-4 px-3 text-sm font-medium whitespace-nowrap",
                  active
                    ? "border-[var(--brand-accent)] font-semibold text-slate-950"
                    : "border-transparent text-slate-700 hover:text-slate-950",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
