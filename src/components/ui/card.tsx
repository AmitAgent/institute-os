import { useId, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** The look of a box, for list items and articles that must match one. */
export const cardClass =
  "rounded-card border border-line bg-surface p-card shadow-card";

/** A box on the page. With a `title` it is a section named by its heading. */
export function Card({
  id,
  title,
  description,
  aside,
  headingClassName = "text-lg",
  className,
  children,
}: {
  /** The heading's id, when a link or a test points at it. */
  id?: string;
  title?: ReactNode;
  description?: ReactNode;
  /** Sits at the right of the heading: a badge or a link. */
  aside?: ReactNode;
  headingClassName?: string;
  className?: string;
  children?: ReactNode;
}) {
  const autoId = useId();
  const headingId = id ?? autoId;
  const box = cn("flex min-w-0 flex-col gap-3", cardClass, className);
  if (!title) return <div className={box}>{children}</div>;
  return (
    <section aria-labelledby={headingId} className={box}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className={cn("font-semibold", headingClassName)}>
          {title}
        </h2>
        {aside}
      </div>
      {description ? (
        <p className="text-sm text-ink-muted">{description}</p>
      ) : null}
      {children}
    </section>
  );
}
