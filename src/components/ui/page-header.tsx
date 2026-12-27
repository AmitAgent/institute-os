import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

/** The top of a page: where it came from, its name, one line about it, and what can be done here. */
export function PageHeader({
  title,
  description,
  back,
  badge,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  back?: { href: string; label: string };
  badge?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      {back ? (
        <Link
          href={back.href}
          className="inline-flex min-h-11 items-center gap-2 self-start text-sm font-medium text-brand underline-offset-4 hover:underline"
        >
          <ArrowLeft aria-hidden className="size-4 shrink-0" />
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-wrap-name text-2xl font-semibold tracking-tight">
              {title}
            </h1>
            {badge}
          </div>
          {description ? (
            <div className="max-w-3xl text-ink-muted">{description}</div>
          ) : null}
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
    </div>
  );
}
