"use client";
import { useRef, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { DataTable } from "@/components/ui/table";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import type { ImportResult, ImportSummary } from "@/modules/student-import";

const m = messages.studentImport;
const PROBLEMS_SHOWN = 200;

const counted = (text: string, count: number) =>
  fill(text, { count: count.toLocaleString("en-IN") });
const day = (iso: string) => iso.split("-").reverse().join("/");

function Summary({ summary }: { summary: ImportSummary }) {
  return (
    <>
      <p>
        {[
          counted(m.newGuardians, summary.newGuardians),
          ...(summary.knownGuardians
            ? [counted(m.knownGuardians, summary.knownGuardians)]
            : []),
        ].join(" · ")}
      </p>
      <DataTable
        caption={m.colGroup}
        headers={[m.colGroup, m.colCount]}
        rows={summary.groups.map((g) => [g.label, g.students])}
      />
    </>
  );
}

/**
 * Choose a file, see what is wrong or what will be made, then import (Phase 104). The file stays in this browser tab and
 * is sent again for the import, so the server keeps nothing in between.
 */
export function StudentImport({
  action,
  canVerify,
}: {
  action: (form: FormData) => Promise<ImportResult>;
  canVerify: boolean;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pending, start] = useTransition();
  const answer = useRef<HTMLDivElement>(null);

  const send = (fingerprint?: string) => {
    const form = new FormData();
    if (file) form.set("file", file);
    if (fingerprint) form.set("fingerprint", fingerprint);
    start(async () => {
      let next: ImportResult;
      try {
        next = await action(form);
      } catch {
        // No internet, or the file was changed on the disk after it was chosen: the browser then refuses to send it.
        next = { status: "refused", problem: m.failed };
      }
      setResult(next);
      requestAnimationFrame(() => answer.current?.focus());
    });
  };
  const again = () => {
    setFile(null);
    setResult(null);
  };

  const waiting = result?.status === "ready";
  return (
    <>
      {result?.status !== "done" && !waiting ? (
        <Card title={m.stepUpload}>
          <form
            className="flex max-w-xl flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <FormField
              label={m.file}
              name="file"
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              required
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setResult(null);
              }}
            />
            <Button type="submit" disabled={pending} className="self-start">
              {pending ? m.checking : m.check}
            </Button>
          </form>
        </Card>
      ) : null}
      <div
        ref={answer}
        tabIndex={-1}
        aria-live="polite"
        className="flex flex-col gap-stack outline-none"
      >
        {result?.status === "refused" ? (
          <Alert variant="error">{result.problem}</Alert>
        ) : null}
        {result?.status === "problems" ? (
          <Card
            title={m.problemsTitle
              .replace("{bad}", result.problems.length.toLocaleString("en-IN"))
              .replace("{total}", result.total.toLocaleString("en-IN"))}
            description={m.problemsText}
          >
            <DataTable
              caption={m.colProblem}
              headers={[m.colRow, m.colStudent, m.colProblem]}
              rows={result.problems.slice(0, PROBLEMS_SHOWN).map((row) => [
                row.number,
                row.name || m.noName,
                <ul key="p" className="flex flex-col gap-1">
                  {row.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>,
              ])}
            />
            {result.problems.length > PROBLEMS_SHOWN ? (
              <p>
                {m.problemsMore.replace(
                  "{count}",
                  (result.problems.length - PROBLEMS_SHOWN).toLocaleString(
                    "en-IN",
                  ),
                )}
              </p>
            ) : null}
          </Card>
        ) : null}
        {result?.status === "ready" ? (
          <Card title={m.stepConfirm}>
            <Alert variant="success">
              {m.readyTitle.replace(
                "{students}",
                counted(m.students, result.summary.students),
              )}
            </Alert>
            <Summary summary={result.summary} />
            <h3 className="font-semibold">{m.sampleHeading}</h3>
            <DataTable
              caption={m.sampleHeading}
              headers={[
                m.colRow,
                m.colStudent,
                m.colDob,
                m.colGroup,
                m.colGuardian,
                m.colPhone,
              ]}
              rows={result.sample.map((row) => [
                row.number,
                row.studentName,
                day(row.dateOfBirth),
                row.group,
                row.guardianName,
                row.phone,
              ])}
            />
            <p className="text-ink-muted">{m.whatHappens}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={pending}
                onClick={() => send(result.fingerprint)}
              >
                {pending
                  ? m.importing
                  : m.confirm.replace(
                      "{students}",
                      counted(m.students, result.summary.students),
                    )}
              </Button>
              <Button variant="secondary" disabled={pending} onClick={again}>
                {m.cancel}
              </Button>
            </div>
          </Card>
        ) : null}
        {result?.status === "done" ? (
          <Card
            title={m.doneTitle.replace(
              "{students}",
              counted(m.students, result.summary.students),
            )}
          >
            <Summary summary={result.summary} />
            <Alert variant="info">
              {canVerify ? m.doneNext : m.doneNextAsk}
            </Alert>
            <div className="flex flex-wrap gap-2">
              {canVerify ? (
                <ButtonLink href="/admin/guardians/verify">
                  {m.verifyGuardians}
                </ButtonLink>
              ) : null}
              <ButtonLink
                variant={canVerify ? "secondary" : "primary"}
                href="/admin/students"
              >
                {m.seeStudents}
              </ButtonLink>
              <Button variant="secondary" onClick={again}>
                {m.another}
              </Button>
            </div>
          </Card>
        ) : null}
      </div>
    </>
  );
}
