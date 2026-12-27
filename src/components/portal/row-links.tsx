import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cardClass } from "@/components/ui/card";
import { cn } from "@/lib/cn";

/** A list of large rows to open: a parent's children, and what there is to see about one child. */
export function RowLinks({
  items,
  columns = false,
}: {
  items: {
    href: string;
    title: string;
    note?: ReactNode;
    icon?: LucideIcon;
  }[];
  /** Two beside each other, three on a wide screen. */
  columns?: boolean;
}) {
  return (
    <ul
      className={cn(
        "grid gap-3",
        columns && "grid-cols-2 gap-2 xl:grid-cols-3",
      )}
    >
      {items.map((item) => (
        <li key={item.href}>
          <Link
            href={item.href}
            className={cn(
              cardClass,
              "flex h-full min-h-14 items-center justify-between gap-3 py-3 hover:border-brand hover:bg-brand-soft",
            )}
          >
            {item.icon ? (
              <item.icon aria-hidden className="size-5 shrink-0 text-brand" />
            ) : null}
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                className={cn(
                  "text-wrap-name font-medium",
                  columns ? "max-sm:text-sm" : "text-lg",
                )}
              >
                {item.title}
              </span>
              {item.note ? (
                <span className="num text-sm text-ink-muted">{item.note}</span>
              ) : null}
            </span>
            <ChevronRight
              aria-hidden
              className={cn(
                "size-5 shrink-0 text-ink-muted",
                columns && "max-sm:hidden",
              )}
            />
          </Link>
        </li>
      ))}
    </ul>
  );
}
