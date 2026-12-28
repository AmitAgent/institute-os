"use client";
import Link from "next/link";
import { useRef, useState, useTransition, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { DataTable } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type {
  AccessList,
  AccessQuery,
  AccessRow,
  InvitesResult,
  LoginsResult,
  LoginState,
  MessageState,
} from "@/modules/students/guardian-access";
import { Choice, GuardianFilters } from "./guardian-filters";

const m = messages.guardianAccess;
const v = messages.verifyGuardians;
type Step = "logins" | "invites" | "agreed";

const LOGIN_TONE: Record<LoginState, Tone> = {
  none: "neutral",
  no_email: "warning",
  shared_email: "warning",
  waiting: "info",
  invited: "success",
};
const MESSAGE_TONE: Record<MessageState, Tone> = {
  yes: "success",
  no: "neutral",
  stopped: "warning",
};
/** Whom each step is for. Others may be ticked too: the button counts only these. */
const FOR: Record<Step, (row: AccessRow) => boolean> = {
  logins: (row) => row.login === "none",
  invites: (row) => row.login === "waiting",
  agreed: (row) => row.messages === "no",
};
const choices = (labels: Record<string, string>) =>
  Object.entries(labels).map(([value, label]) => ({ value, label }));

/**
 * Verified guardians: logins, invitations and message permission (Phase 112). Three buttons that never do each other's
 * work; each says how many and asks first. Ticks count for the page on the screen and are gone after every step.
 */
export function GuardianAccess({
  first,
  areaOptions,
  load,
  makeLogins,
  sendInvites,
  recordAgreement,
}: {
  first: AccessList;
  areaOptions: { value: string; label: string }[];
  load: (query: AccessQuery) => Promise<AccessList | null>;
  makeLogins: (ids: string[], areas: string[]) => Promise<LoginsResult | null>;
  sendInvites: (ids: string[]) => Promise<InvitesResult | null>;
  recordAgreement: (
    ids: string[],
    input: { agreed: boolean; how: string },
  ) => Promise<{ guardians: number } | null>;
}) {
  const [list, setList] = useState(first);
  const [query, setQuery] = useState<AccessQuery>({});
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [step, setStep] = useState<Step | null>(null);
  const [areas, setAreas] = useState<ReadonlySet<string>>(new Set());
  const [agreed, setAgreed] = useState(false);
  const [how, setHow] = useState("");
  const [notes, setNotes] = useState<
    { kind: "success" | "warning" | "error"; text: ReactNode }[]
  >([]);
  const [pending, start] = useTransition();
  const latest = useRef(0);

  const refresh = async (next: AccessQuery) => {
    const mine = ++latest.current;
    const answer = await load(next).catch(() => null);
    // A slower answer to an older question must not replace a newer list.
    if (mine !== latest.current) return;
    setTicked(new Set());
    if (answer) setList(answer);
    else setNotes([{ kind: "error", text: v.loadFailed }]);
  };
  const show = (next: AccessQuery) => {
    setQuery(next);
    setNotes([]);
    start(() => refresh(next));
  };

  const chosen = list.rows.filter((row) => ticked.has(row.guardianId));
  const all = list.rows.length > 0 && chosen.length === list.rows.length;
  const of = (one: Step) => chosen.filter(FOR[one]);
  const people = step ? of(step) : [];
  const count = people.length;
  const askAreas = step === "logins" && people.some((row) => row.needsAreas);
  const filtered = Boolean(
    query.status || query.group || query.added || query.search,
  );

  const ask = (next: Step) => {
    setNotes([]);
    // Every time a new decision: nothing is ticked beforehand.
    setAreas(new Set());
    setAgreed(false);
    setHow("");
    setStep(next);
  };
  const run = (work: (ids: string[]) => Promise<typeof notes | null>) =>
    start(async () => {
      const said = await work(people.map((row) => row.guardianId)).catch(
        () => null,
      );
      setStep(null);
      setNotes(said ?? [{ kind: "error", text: m.failed }]);
      await refresh(query);
    });

  const saveLogins = () =>
    run(async (ids) => {
      const result = await makeLogins(ids, askAreas ? [...areas] : []);
      if (!result) return null;
      return [
        ...(result.created > 0
          ? [
              {
                kind: "success" as const,
                text: fill(m.loginDone, { count: result.created }),
              },
            ]
          : []),
        ...(result.skipped.length > 0
          ? [
              {
                kind: "warning" as const,
                text: (
                  <>
                    <p>{m.skippedTitle}</p>
                    <ul className="list-disc pl-5">
                      {result.skipped.map(({ name, reason }, i) => (
                        <li key={i}>
                          {fill(m.skipped, { name, reason: m.reasons[reason] })}
                        </li>
                      ))}
                    </ul>
                  </>
                ),
              },
            ]
          : []),
      ];
    });
  const saveInvites = () =>
    run(async (ids) => {
      const result = await sendInvites(ids);
      if (!result) return null;
      return [
        ...(result.notConfigured
          ? [{ kind: "error" as const, text: m.inviteNotConfigured }]
          : [
              {
                kind: "success" as const,
                text: fill(m.inviteDone, { count: result.sent }),
              },
            ]),
        ...(result.failed > 0
          ? [
              {
                kind: "warning" as const,
                text: fill(m.inviteFailed, { count: result.failed }),
              },
            ]
          : []),
      ];
    });
  const saveAgreed = () =>
    run(async (ids) => {
      const result = await recordAgreement(ids, { agreed, how });
      if (!result) return null;
      const left = ids.length - result.guardians;
      return [
        {
          kind: "success" as const,
          text: fill(m.agreedDone, { count: result.guardians }),
        },
        ...(left > 0
          ? [
              {
                kind: "warning" as const,
                text: fill(m.agreedSkipped, { count: left }),
              },
            ]
          : []),
      ];
    });

  const button = (one: Step, label: string) => {
    const n = of(one).length;
    return (
      <Button
        variant={one === "logins" ? "primary" : "secondary"}
        disabled={pending || n === 0}
        onClick={() => ask(one)}
      >
        {n > 0 ? fill(m.withCount, { action: label, count: n }) : label}
      </Button>
    );
  };

  return (
    <>
      <GuardianFilters
        groups={list.groups}
        days={list.days}
        query={query}
        searchLabel={m.search}
        onChange={(next) => show({ ...next, page: 1 })}
      >
        <Choice
          label={m.status}
          every={m.everyone}
          value={query.status ?? ""}
          options={choices(m.statuses)}
          onChange={(status) => show({ ...query, status, page: 1 })}
        />
      </GuardianFilters>

      <div className="flex flex-col gap-3">
        <div aria-live="polite" className="flex flex-col gap-2">
          {notes.map((note, i) => (
            <Alert key={i} variant={note.kind}>
              {note.text}
            </Alert>
          ))}
        </div>
        {list.rows.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-medium">
                {fill(m.found, {
                  count:
                    list.total === 1 ? 1 : list.total.toLocaleString("en-IN"),
                })}
                {chosen.length > 0
                  ? ` · ${fill(m.ticked, { count: chosen.length })}`
                  : null}
              </p>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={all}
                  disabled={pending}
                  onChange={() =>
                    setTicked(
                      new Set(
                        all ? [] : list.rows.map((row) => row.guardianId),
                      ),
                    )
                  }
                />
                {fill(v.tickAll, { count: list.rows.length })}
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              {button("agreed", m.recordAgreed)}
              {button("invites", m.sendInvites)}
              {button("logins", m.makeLogins)}
            </div>
          </div>
        ) : null}
      </div>

      <div aria-busy={pending} className={pending ? "opacity-60" : undefined}>
        <DataTable
          caption={m.tabAccess}
          headers={[m.colGuardian, m.colStudents, m.colLogin, m.colMessages]}
          titleColumns={1}
          emptyTitle={filtered ? m.noMatches : m.noneYet}
          rows={list.rows.map((row) => [
            <span key="g" className="flex items-start gap-3">
              <input
                type="checkbox"
                className="mt-3 size-5 shrink-0"
                aria-label={fill(m.tickOne, { guardian: row.name })}
                checked={ticked.has(row.guardianId)}
                disabled={pending}
                onChange={() => {
                  const next = new Set(ticked);
                  if (!next.delete(row.guardianId)) next.add(row.guardianId);
                  setTicked(next);
                }}
              />
              <span className="flex min-w-0 flex-col">
                <Link
                  href={`/admin/guardians/${row.guardianId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {row.name}
                </Link>
                <span className="font-normal whitespace-nowrap text-ink-muted">
                  {row.phone}
                </span>
                <span className="font-normal break-all text-ink-muted">
                  {row.email ?? m.noEmail}
                </span>
              </span>
            </span>,
            <span key="s" className="flex flex-col">
              {row.students.map((x) => (
                <span key={x.id}>
                  {fill(m.student, {
                    name: x.name,
                    groups: x.groups.join(", ") || messages.students.noGroup,
                  })}
                </span>
              ))}
            </span>,
            <span key="l" className="flex flex-col items-start gap-1">
              <Badge tone={LOGIN_TONE[row.login]}>{m.login[row.login]}</Badge>
              <span className="text-sm text-ink-muted">
                {row.areas.length > 0
                  ? fill(m.sees, {
                      areas: areaOptions
                        .filter((x) => row.areas.some((a) => a === x.value))
                        .map((x) => x.label)
                        .join(", "),
                    })
                  : m.seesNothing}
              </span>
            </span>,
            <Badge
              key="m"
              tone={MESSAGE_TONE[row.messages]}
              className="whitespace-nowrap"
            >
              {m.message[row.messages]}
            </Badge>,
          ])}
        />
      </div>

      {list.pages > 1 ? (
        <nav
          className="flex flex-wrap items-center gap-4"
          aria-label={m.tabAccess}
        >
          <Button
            variant="secondary"
            disabled={pending || list.page <= 1}
            onClick={() => show({ ...query, page: list.page - 1 })}
          >
            {v.previous}
          </Button>
          <span>{fill(v.onPage, { page: list.page, pages: list.pages })}</span>
          <Button
            variant="secondary"
            disabled={pending || list.page >= list.pages}
            onClick={() => show({ ...query, page: list.page + 1 })}
          >
            {v.next}
          </Button>
        </nav>
      ) : null}

      <Dialog
        open={step === "logins"}
        onClose={() => setStep(null)}
        title={fill(m.loginTitle, { count })}
      >
        <div className="flex flex-col gap-4 text-base">
          <p>{m.loginText}</p>
          {askAreas ? (
            <fieldset className="flex flex-col">
              <legend className="font-medium">{m.loginAreas}</legend>
              <p className="text-sm text-ink-muted">{m.loginAreasHint}</p>
              {areaOptions.map((area) => (
                <label
                  key={area.value}
                  className="flex min-h-11 items-center gap-3"
                >
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={areas.has(area.value)}
                    onChange={() => {
                      const next = new Set(areas);
                      if (!next.delete(area.value)) next.add(area.value);
                      setAreas(next);
                    }}
                  />
                  {area.label}
                </label>
              ))}
            </fieldset>
          ) : null}
          <Button
            className="self-start"
            disabled={pending || count === 0 || (askAreas && areas.size === 0)}
            onClick={saveLogins}
          >
            {pending ? m.working : fill(m.loginConfirm, { count })}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={step === "invites"}
        onClose={() => setStep(null)}
        title={fill(m.inviteTitle, { count })}
      >
        <div className="flex flex-col gap-4 text-base">
          <p>{m.inviteText}</p>
          <Button
            className="self-start"
            disabled={pending || count === 0}
            onClick={saveInvites}
          >
            {pending ? m.working : fill(m.inviteConfirm, { count })}
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={step === "agreed"}
        onClose={() => setStep(null)}
        title={fill(m.agreedTitle, { count })}
      >
        <div className="flex flex-col gap-4 text-base">
          <p>{m.agreedText}</p>
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0"
              checked={agreed}
              onChange={() => setAgreed(!agreed)}
            />
            {m.agreedCheckbox}
          </label>
          <Choice
            label={m.agreedHow}
            every={m.choose}
            value={how}
            options={choices(m.how)}
            onChange={setHow}
          />
          <Button
            className="self-start"
            disabled={pending || count === 0 || !agreed || !how}
            onClick={saveAgreed}
          >
            {pending ? m.working : fill(m.agreedConfirm, { count })}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
