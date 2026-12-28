"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { messages } from "@/lib/messages";
import type { StudentRows } from "@/modules/students/student-list";
import { useNumberSearch } from "./number-search";
import { StudentTable } from "./student-table";

const m = messages.students;

/** The search box's input on the Students page: it shows the name from the address, or the number from memory. */
export function StudentSearchInput({
  id,
  name,
  byNumber,
}: {
  id: string;
  name: string;
  byNumber: boolean;
}) {
  const number = useNumberSearch();
  const value = byNumber ? (number ?? "") : name;
  return (
    <Input
      key={value}
      id={id}
      name="q"
      type="search"
      maxLength={100}
      autoComplete="off"
      defaultValue={value}
    />
  );
}

/** The students found by a number. The text is sent with a POST (a server action), never in an address (Phase 111). */
export function NumberResults({
  page,
  withGuardians,
  search,
}: {
  page: number;
  withGuardians: boolean;
  search: (text: string, page: number) => Promise<StudentRows | null>;
}) {
  const router = useRouter();
  const text = useNumberSearch();
  const [answer, setAnswer] = useState<{
    text: string;
    page: number;
    list: StudentRows | null;
  } | null>(null);

  useEffect(() => {
    if (text === null) {
      // After a reload there is no number any more: show everyone.
      router.replace("/admin/students");
      return;
    }
    let old = false;
    search(text, page)
      .catch(() => null)
      .then((list) => {
        // A slower answer to an older question must not replace a newer list.
        if (!old) setAnswer({ text, page, list });
      });
    return () => {
      old = true;
    };
  }, [text, page, search, router]);

  const ready = answer?.text === text && answer.page === page;
  return (
    <div aria-live="polite" aria-busy={!ready} className="flex flex-col gap-4">
      {!ready ? (
        <p className="text-ink-muted">{m.searching}</p>
      ) : answer.list ? (
        <StudentTable
          list={answer.list}
          withGuardians={withGuardians}
          searched
          query={{ by: "number" }}
        />
      ) : (
        <Alert variant="error">{m.searchFailed}</Alert>
      )}
    </div>
  );
}
