"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * A menu that opens in place. It is a `<details>`, so it works before (or without) JavaScript; this only adds what
 * people expect of a menu: Escape, a click elsewhere and going to another page close it.
 */
export function PopMenu({
  label,
  summary,
  className,
  children,
}: {
  /** Read aloud in place of the summary, when that is only a picture. */
  label?: string;
  summary: ReactNode;
  className: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);
  useEffect(() => {
    const close = (event: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        el.open = false;
        el.querySelector("summary")?.focus();
      } else if (!el.contains(event.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("focusin", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("focusin", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details ref={ref} className="relative">
      <summary
        aria-label={label}
        className={`no-marker cursor-pointer ${className}`}
      >
        {summary}
      </summary>
      {children}
    </details>
  );
}
