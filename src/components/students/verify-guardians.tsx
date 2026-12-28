"use client";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DataTable } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type { VerifyQuery, VerifyQueue } from "@/modules/students/verify-queue";
import { Choice, GuardianFilters } from "./guardian-filters";

const m = messages.verifyGuardians;
const EVERYONE: VerifyQuery = {};
/** The unverified guardians: filter, tick, confirm (Phase 109). Ticks count for the page on the screen only. */
export function VerifyGuardians({
  first,
  methods,
  load,
  verify,
}: {
  first: VerifyQueue;
  methods: { value: string; label: string }[];
  load: (query: VerifyQuery) => Promise<VerifyQueue | null>;
  verify: (
    linkIds: string[],
    method: string,
  ) => Promise<{ verified: number } | null>;
}) {
  const [queue, setQueue] = useState(first);
  const [query, setQuery] = useState<VerifyQuery>(EVERYONE);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [method, setMethod] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const latest = useRef(0);

  const refresh = async (next: VerifyQuery) => {
    const mine = ++latest.current;
    const answer = await load(next).catch(() => null);
    // A slower answer to an older question must not replace a newer list.
    if (mine !== latest.current) return;
    if (answer) {
      setQueue(answer);
      setTicked(new Set());
    } else setNote({ ok: false, text: m.loadFailed });
  };
  const show = (next: VerifyQuery) => {
    setQuery(next);
    setNote(null);
    start(() => refresh(next));
  };

  const chosen = queue.rows.filter((row) => ticked.has(row.linkId));
  const guardians = new Set(chosen.map((row) => row.guardianId)).size;
  const students = new Set(chosen.map((row) => row.studentId)).size;
  const all = queue.rows.length > 0 && chosen.length === queue.rows.length;
  const filtered = Boolean(query.group || query.added || query.search);

  const save = () =>
    start(async () => {
      const ids = chosen.map((row) => row.linkId);
      const result = await verify(ids, method).catch(() => null);
      setAsking(false);
      if (!result) {
        setNote({ ok: false, text: m.failed });
        return;
      }
      setNote({
        ok: true,
        text: fill(result.verified < ids.length ? m.doneSome : m.done, {
          count: result.verified,
        }),
      });
      await refresh(query);
    });

  return (
    <>
      <GuardianFilters
        groups={queue.groups}
        days={queue.days}
        query={query}
        searchLabel={m.search}
        onChange={(next) => show({ ...next, page: 1 })}
      />

      <div className="flex flex-col gap-3">
        <div aria-live="polite">
          {note ? (
            <Alert variant={note.ok ? "success" : "error"}>{note.text}</Alert>
          ) : null}
        </div>

        {queue.rows.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">
                {fill(m.found, { count: queue.total })}
              </p>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={all}
                  disabled={pending}
                  onChange={() =>
                    setTicked(
                      new Set(all ? [] : queue.rows.map((row) => row.linkId)),
                    )
                  }
                />
                {fill(m.tickAll, { count: queue.rows.length })}
              </label>
            </div>
            <Button
              disabled={pending || chosen.length === 0}
              onClick={() => {
                setNote(null);
                setAsking(true);
              }}
            >
              {chosen.length > 0
                ? fill(m.markCount, { count: chosen.length })
                : m.mark}
            </Button>
          </div>
        ) : null}
      </div>

      <div aria-busy={pending} className={pending ? "opacity-60" : undefined}>
        <DataTable
          caption={m.title}
          headers={[m.colStudent, m.colGroup, m.colGuardian, m.colAdded]}
          titleColumns={2}
          emptyTitle={filtered ? m.noMatches : m.noneLeft}
          rows={queue.rows.map((row) => [
            <span key="s" className="flex items-center gap-3">
              <input
                type="checkbox"
                className="size-5 shrink-0"
                aria-label={fill(m.tickOne, {
                  guardian: row.guardianName,
                  student: row.studentName,
                })}
                checked={ticked.has(row.linkId)}
                disabled={pending}
                onChange={() => {
                  const next = new Set(ticked);
                  if (!next.delete(row.linkId)) next.add(row.linkId);
                  setTicked(next);
                }}
              />
              <Link
                href={`/admin/students/${row.studentId}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {row.studentName}
              </Link>
            </span>,
            row.groups.length > 0 ? (
              row.groups.join(", ")
            ) : (
              <span key="g" className="text-ink-muted">
                {messages.students.noGroup}
              </span>
            ),
            <span key="p" className="flex flex-col">
              <span>
                {row.guardianName} · {row.relation}
              </span>
              <span className="whitespace-nowrap text-ink-muted">
                {row.phone}
              </span>
            </span>,
            <span key="d" className="whitespace-nowrap">
              {row.addedOn}
            </span>,
          ])}
        />
      </div>

      {queue.pages > 1 ? (
        <nav className="flex flex-wrap items-center gap-4" aria-label={m.title}>
          <Button
            variant="secondary"
            disabled={pending || queue.page <= 1}
            onClick={() => show({ ...query, page: queue.page - 1 })}
          >
            {m.previous}
          </Button>
          <span>
            {fill(m.onPage, { page: queue.page, pages: queue.pages })}
          </span>
          <Button
            variant="secondary"
            disabled={pending || queue.page >= queue.pages}
            onClick={() => show({ ...query, page: queue.page + 1 })}
          >
            {m.next}
          </Button>
        </nav>
      ) : null}

      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title={fill(m.confirmTitle, { guardians })}
      >
        <div className="flex flex-col gap-4 text-base">
          <p>{fill(m.confirmText, { students })}</p>
          <p className="text-ink-muted">{m.confirmAfter}</p>
          <Choice
            label={messages.students.verifyMethod}
            every={messages.students.chooseMethod}
            value={method}
            options={methods}
            onChange={setMethod}
          />
          <Button
            className="self-start"
            disabled={pending || !method || chosen.length === 0}
            onClick={save}
          >
            {pending ? m.saving : fill(m.confirm, { guardians })}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
