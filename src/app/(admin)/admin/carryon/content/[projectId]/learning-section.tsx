import {
  ButtonForm,
  TranscriptUploadForm,
  LibraryLinkForm,
} from "@/components/carryon/content-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  chaptersAsDescription,
  formatTimestamp,
  formatWhen,
  listLearningDrafts,
  listTranscripts,
  type ChaptersContent,
  type LearningDraftView,
  type NotesContent,
  type ProjectDetail,
  type QuizContent,
} from "@/modules/ai-carryon";
import type { AccessContext } from "@/modules/identity-access/policy";
import { listLearningGroupChoices } from "@/modules/learning";
import {
  approveTranscriptAction,
  decideLearningAction,
  discardTranscriptAction,
  fetchCaptionsAction,
  generateLearningAction,
  sendToLibraryAction,
  uploadTranscriptAction,
} from "../actions";

const l = messages.carryon.learning;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

function Sources({ sources }: { sources: number[] }) {
  return (
    <span className="text-xs text-slate-700">
      {" "}
      [{l.sourcesLabel}: {sources.join(", ")}]
    </span>
  );
}

function DraftBody({ draft }: { draft: LearningDraftView }) {
  if (draft.kind === "chapters") {
    const text = chaptersAsDescription(draft.content as ChaptersContent);
    return (
      <>
        <p className="text-sm text-slate-700">{l.chaptersHint}</p>
        <pre className="whitespace-pre-wrap rounded bg-slate-100 p-2 text-sm">
          {text}
        </pre>
      </>
    );
  }
  if (draft.kind === "notes") {
    const notes = draft.content as NotesContent;
    return (
      <div className="flex flex-col gap-2">
        <p className="font-semibold">{notes.title}</p>
        {notes.sections.map((s, i) => (
          <div key={i}>
            <p className="font-medium">{s.heading}</p>
            <ul className="list-disc pl-5">
              {s.points.map((p, j) => (
                <li key={j} className="break-words">
                  {p.text}
                  <Sources sources={p.sources} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    );
  }
  const quiz = draft.content as QuizContent;
  return (
    <ol className="flex list-decimal flex-col gap-2 pl-5">
      {quiz.questions.map((q, i) => (
        <li key={i} className="break-words">
          {q.question}
          <Sources sources={q.sources} />
          <ol className="list-[upper-alpha] pl-5">
            {q.options.map((o, j) => (
              <li
                key={j}
                className={j === q.answer ? "font-semibold" : undefined}
              >
                {o}
              </li>
            ))}
          </ol>
          <p className="text-sm text-slate-700">
            {l.answerLabel}: {q.explanation}
          </p>
        </li>
      ))}
    </ol>
  );
}

/** Phase 36 part of the project page: transcript, its approval, and chapters, notes and quizzes with review. */
export async function LearningSection({
  access,
  project,
  canManage,
  timeZone,
}: {
  access: AccessContext;
  project: ProjectDetail;
  canManage: boolean;
  timeZone: string;
}) {
  const db = getDb();
  const [transcripts, drafts] = await Promise.all([
    listTranscripts(db, access, project.id),
    listLearningDrafts(db, access, project.id),
  ]);
  const active =
    transcripts.find((t) => t.state === "waiting" || t.state === "ready") ??
    null;
  const approved = active?.state === "ready" && active.approved;
  const needsGroups =
    canManage &&
    drafts.some(
      (d) =>
        d.state === "approved" && d.kind !== "chapters" && !d.libraryItemId,
    );
  const groups = needsGroups ? await listLearningGroupChoices(db, access) : [];
  const projectHidden = { projectId: project.id };

  return (
    <section
      aria-labelledby="learning-heading"
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id="learning-heading" className="text-xl font-semibold">
        {l.heading}
      </h2>
      <p className="text-sm text-slate-700">{l.intro}</p>

      {active ? (
        <div className="flex flex-col gap-2 rounded-md border border-slate-300 p-3">
          <p className="font-medium">
            {fill(l.summary, {
              source: l.sources[active.source],
              state: l.states[active.state],
              count: active.segmentCount,
            })}
            {approved ? ` · ${l.approved}` : ""}
          </p>
          {active.state === "waiting" && active.nextAttemptAt ? (
            <p className="text-sm text-slate-700">
              {fill(l.waitingLine, {
                attempts: active.attempts,
                error: active.errorCode ?? "",
                when: formatWhen(active.nextAttemptAt, timeZone),
              })}
            </p>
          ) : null}
          {active.state === "ready" ? (
            <details>
              <summary className="min-h-11 cursor-pointer py-2">
                {l.showTranscript}
              </summary>
              <ol
                start={0}
                className="flex max-h-96 flex-col gap-1 overflow-y-auto text-sm"
              >
                {active.segments.map((s, i) => (
                  <li key={i} className="break-words">
                    <span className="font-mono text-slate-700">
                      [{i}] {formatTimestamp(s.s)}
                    </span>{" "}
                    {s.t}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
          {canManage ? (
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {active.state === "ready" && !active.approved ? (
                <ButtonForm
                  action={approveTranscriptAction}
                  label={l.approve}
                  pendingLabel={l.approving}
                  hidden={{ ...projectHidden, transcriptId: active.id }}
                />
              ) : null}
              <ButtonForm
                action={discardTranscriptAction}
                label={l.discard}
                pendingLabel={l.discarding}
                hidden={{ ...projectHidden, transcriptId: active.id }}
                variant="secondary"
              />
            </div>
          ) : null}
        </div>
      ) : canManage ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-700">{l.fetchHint}</p>
          <ButtonForm
            action={fetchCaptionsAction}
            label={l.fetch}
            pendingLabel={l.fetching}
            hidden={projectHidden}
          />
          <TranscriptUploadForm
            action={uploadTranscriptAction}
            projectId={project.id}
          />
        </div>
      ) : null}

      {!approved && drafts.length === 0 ? (
        <Alert variant="info">{l.needsApproval}</Alert>
      ) : null}
      {approved && canManage ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {(["chapters", "notes", "quiz"] as const).map((kind) => (
            <ButtonForm
              key={kind}
              action={generateLearningAction}
              label={l.generate[kind]}
              pendingLabel={l.generating}
              hidden={{ ...projectHidden, kind }}
              variant="secondary"
            />
          ))}
        </div>
      ) : null}

      {drafts.map((d) => (
        <details
          key={d.id}
          open={d.state === "needs_review"}
          className="rounded-md border border-slate-300 p-3"
        >
          <summary className="min-h-11 cursor-pointer py-2 font-medium">
            {fill(l.draftLine, {
              kind: l.kinds[d.kind],
              version: d.version,
              state: l.draftStates[d.state],
              dropped:
                d.droppedClaims > 0
                  ? ` · ${fill(l.droppedNote, { count: d.droppedClaims }).trim()}`
                  : "",
            })}
            {d.libraryItemId ? ` · ${l.inLibrary}` : ""}
          </summary>
          <div className="flex flex-col gap-3 pt-2">
            {d.content.partial ? (
              <Alert variant="info">{l.partial}</Alert>
            ) : null}
            <DraftBody draft={d} />
            {canManage && d.state === "needs_review" ? (
              <div className="flex flex-col gap-2 sm:flex-row">
                <ButtonForm
                  action={decideLearningAction}
                  label={l.approveDraft}
                  pendingLabel={l.deciding}
                  hidden={{
                    ...projectHidden,
                    draftId: d.id,
                    decision: "approve",
                  }}
                />
                <ButtonForm
                  action={decideLearningAction}
                  label={l.rejectDraft}
                  pendingLabel={l.deciding}
                  hidden={{
                    ...projectHidden,
                    draftId: d.id,
                    decision: "reject",
                  }}
                  variant="secondary"
                />
              </div>
            ) : null}
            {canManage &&
            d.state === "approved" &&
            d.kind !== "chapters" &&
            !d.libraryItemId &&
            groups.length > 0 ? (
              <LibraryLinkForm
                action={sendToLibraryAction}
                draftId={d.id}
                projectId={project.id}
                groups={groups}
              />
            ) : null}
            {d.libraryItemId ? (
              <a
                href={`/admin/homework/${d.libraryItemId}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {l.openLibrary}
              </a>
            ) : null}
          </div>
        </details>
      ))}
    </section>
  );
}
