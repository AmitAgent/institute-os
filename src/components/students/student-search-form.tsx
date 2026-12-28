"use client";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { isPrivateSearch } from "@/lib/private-search";
import { setNumberSearch } from "./number-search";

const PAGE = "/admin/students";

/**
 * A search box for students, in the top bar and on the Students page (Phase 111). A name goes in the address as before;
 * a number stays in memory. The form has an action function and no address, so even a press of Enter before the page is
 * ready puts nothing in the address.
 */
export function StudentSearchForm({
  className,
  children,
}: {
  className?: string;
  /** Holds one input named `q`, with autocomplete off: the browser would offer typed numbers to the next person. */
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <form
      role="search"
      className={className}
      action={(form: FormData) => {
        const text = String(form.get("q") ?? "").trim();
        const number = isPrivateSearch(text);
        // A name leaves the number in memory: clearing it would make the open number results send everyone to the full
        // list, over this search. Back then still shows those results.
        if (number) setNumberSearch(text);
        router.push(
          number
            ? `${PAGE}?by=number`
            : text
              ? `${PAGE}?${new URLSearchParams({ q: text })}`
              : PAGE,
        );
      }}
    >
      {children}
    </form>
  );
}
