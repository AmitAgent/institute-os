import { cardClass } from "@/components/ui/card";
import type {
  PracticeAttemptView,
  PracticeListItem,
} from "@/modules/education/practice";
import { pictureList } from "@/modules/education/pictures";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { messages } from "@/lib/messages";
import {
  speechLanguage,
  spokenParts,
  trueFalseLabel,
} from "@/modules/education/read-aloud";
import { Picture } from "./picture";
import { ReadAloudButton } from "./read-aloud-button";

/**
 * Student-facing practice screens (Phase 62, ADR-0067), shared by the student portal and the parent portal. Plain
 * forms with no script: every step is a POST that saves, so a weak connection or a reload loses nothing. Only the
 * read-aloud button needs script, and it is absent without it. Nothing here shows points, ranks, timers or other
 * children.
 */
const m = messages.practice;

export type PracticeFormAction = (form: FormData) => void | Promise<void>;
export type PracticeActions = {
  start: PracticeFormAction;
  save: PracticeFormAction;
  hint: PracticeFormAction;
  move: PracticeFormAction;
  finish: PracticeFormAction;
};

const fmt = (text: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (t, [k, v]) => t.replace(`{${k}}`, String(v)),
    text,
  );

const hidden = (extra: Record<string, string>) =>
  Object.entries(extra).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

export function PracticeNotice({ code }: { code: string | null }) {
  if (!code) return null;
  const text = (m.notices as Record<string, string>)[code];
  return text ? <Alert variant="warning">{text}</Alert> : null;
}

export function PracticeList({
  items,
  action,
  extra = {},
  basePath,
  zone,
  formatDate,
}: {
  items: PracticeListItem[];
  action: PracticeFormAction;
  extra?: Record<string, string>;
  basePath: string;
  zone: string;
  formatDate: (date: Date, zone: string) => string;
}) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.activityId}>
          <article className={cn(cardClass, "flex flex-col gap-2")}>
            <h2 className="text-wrap-name text-lg font-semibold">
              {item.title}
            </h2>
            <p className="text-sm text-ink-muted">
              {fmt(m.meta, {
                subject: item.subjectName,
                concept: item.conceptTitle,
              })}{" "}
              · {fmt(m.questions, { count: item.questionCount })}
            </p>
            <details className="text-sm">
              <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
                {m.offline}
              </summary>
              <p>{item.offlineAlternative}</p>
            </details>
            {item.submittedCount ? (
              <p className="text-sm text-ink-muted">
                {fmt(m.handedIn, {
                  count: item.submittedCount,
                  date: item.lastSubmittedAt
                    ? formatDate(item.lastSubmittedAt, zone)
                    : "",
                })}
              </p>
            ) : null}
            <form action={action} className="flex flex-wrap gap-3">
              {hidden(extra)}
              <input type="hidden" name="activityId" value={item.activityId} />
              <input type="hidden" name="key" value={crypto.randomUUID()} />
              <Button type="submit">
                {item.openAttemptId
                  ? m.resume
                  : item.submittedCount
                    ? m.again
                    : m.start}
              </Button>
              {item.submittedCount ? (
                <a
                  href={`${basePath}/activity/${item.activityId}`}
                  className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                >
                  {m.readAgain}
                </a>
              ) : null}
            </form>
          </article>
        </li>
      ))}
    </ul>
  );
}

type PracticeQuestion = PracticeAttemptView["questions"][number];

/** A closed question with pictures is answered with one tap on a big tile (ADR-0098). */
const isPictureQuestion = (q: PracticeQuestion) =>
  (q.type === "multiple_choice" || q.type === "true_false") &&
  !!(q.picture || q.optionPictures?.some(Boolean));

/** Each tile is a submit button carrying its answer, so tapping saves without any script. */
function PictureChoices({
  q,
  language,
}: {
  q: PracticeQuestion;
  language: string;
}) {
  const values = q.type === "true_false" ? ["True", "False"] : q.options;
  const labels =
    q.type === "true_false"
      ? values.map((v) => trueFalseLabel(v, language))
      : q.options;
  // Very large type only suits answers like "3" or "U"; a word would break in the middle on a phone.
  const short = labels.every((label) => [...label].length <= 3);
  return (
    <div
      role="group"
      aria-label={m.tapAnswer}
      className="grid grid-cols-2 gap-3 sm:grid-cols-3"
    >
      {values.map((value, i) => {
        const chosen = q.response.toLowerCase() === value.toLowerCase();
        const right = chosen && q.outcome === "understood";
        const spec = q.optionPictures?.[i];
        const many = pictureList(spec).length > 1;
        return (
          <button
            key={value}
            type="submit"
            name="response"
            value={value}
            aria-pressed={chosen}
            className={cn(
              "relative flex min-h-28 flex-col items-center justify-center gap-2 rounded-card border-4 bg-surface p-3 text-ink hover:bg-sunken",
              right
                ? "border-success bg-success-soft"
                : chosen
                  ? "border-warning bg-warning-soft"
                  : "border-line-strong",
            )}
          >
            {right ? (
              <span
                aria-hidden="true"
                className="absolute -right-3 -top-3 flex h-9 w-9 items-center justify-center rounded-full bg-success text-xl font-bold text-surface"
              >
                ✓
              </span>
            ) : null}
            <Picture
              spec={spec}
              className="justify-center"
              itemClassName={many ? "h-10 w-10" : "h-24 w-24"}
            />
            <span
              className={cn(
                "text-wrap-name font-semibold",
                !spec && short ? "text-4xl" : "text-lg",
              )}
            >
              {labels[i]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function AnswerInput({
  q,
  language,
}: {
  q: PracticeAttemptView["questions"][number];
  language: string;
}) {
  if (q.type === "true_false" || q.type === "multiple_choice") {
    const values = q.type === "true_false" ? ["True", "False"] : q.options;
    const options =
      q.type === "true_false"
        ? values.map((v) => trueFalseLabel(v, language))
        : q.options;
    return (
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">{m.yourAnswer}</legend>
        {options.map((label, i) => (
          <label
            key={values[i]}
            className="flex min-h-11 items-center gap-3 rounded-control border border-line-strong bg-surface px-3 has-checked:border-brand has-checked:bg-brand-soft"
          >
            <input
              type="radio"
              name="response"
              value={values[i]}
              defaultChecked={
                q.response.toLowerCase() === values[i]!.toLowerCase()
              }
            />
            <span className="text-wrap-name">{label}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  const long = q.type === "worked_problem" || q.type === "long_answer";
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">{m.yourAnswer}</span>
      {long ? (
        <textarea
          name="response"
          rows={6}
          maxLength={1000}
          defaultValue={q.response}
          className="rounded-control border border-line-strong bg-surface p-2 text-base text-ink"
        />
      ) : (
        <input
          name="response"
          maxLength={1000}
          defaultValue={q.response}
          className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
        />
      )}
    </label>
  );
}

/** One question at a time with its feedback, hint, and move or finish buttons. */
export function PracticeRunner({
  attempt,
  actions,
  extra = {},
  lang,
}: {
  attempt: PracticeAttemptView;
  actions: PracticeActions;
  extra?: Record<string, string>;
  lang: string;
}) {
  const q = attempt.questions[attempt.currentIndex]!;
  const last = attempt.currentIndex === attempt.questionCount - 1;
  const base = { ...extra, attemptId: attempt.attemptId };
  const pictures = isPictureQuestion(q);
  return (
    <div className="flex flex-col gap-4" lang={lang}>
      <p className="text-sm text-ink-muted">
        {fmt(m.question, {
          n: q.index + 1,
          total: attempt.questionCount,
        })}
      </p>
      <p
        className={cn(
          "text-wrap-name whitespace-pre-line",
          pictures ? "text-2xl font-semibold" : "text-lg",
        )}
      >
        {q.prompt}
      </p>
      <ReadAloudButton
        key={`${attempt.attemptId}-${q.index}`}
        parts={spokenParts(q, attempt.language)}
        language={speechLanguage(q, attempt.language)}
      />
      <Picture spec={q.picture} />
      <form action={actions.save} className="flex flex-col gap-3">
        {hidden({ ...base, index: String(q.index) })}
        {pictures ? (
          <PictureChoices q={q} language={attempt.language} />
        ) : (
          <>
            <AnswerInput q={q} language={attempt.language} />
            <Button type="submit" className="self-start">
              {m.saveAnswer}
            </Button>
          </>
        )}
      </form>
      {q.hint ? (
        <Alert variant="info" title={m.hintLabel}>
          {q.hint}
        </Alert>
      ) : q.canAskHint ? (
        <form action={actions.hint}>
          {hidden({ ...base, index: String(q.index) })}
          <Button type="submit" variant="secondary">
            {m.hint}
          </Button>
        </form>
      ) : null}
      {q.outcome ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">{m.outcomes[q.outcome]}</p>
          {q.feedback.map((f) => (
            <Alert
              key={`${f.source}-${f.text}`}
              variant={q.outcome === "understood" ? "success" : "info"}
            >
              {f.text}
            </Alert>
          ))}
        </div>
      ) : q.response ? null : (
        <p className="text-sm text-ink-muted">{m.skipNote}</p>
      )}
      <div className="flex flex-wrap gap-3">
        {q.index > 0 ? (
          <form action={actions.move}>
            {hidden({ ...base, index: String(q.index - 1) })}
            <Button type="submit" variant="secondary">
              {m.previous}
            </Button>
          </form>
        ) : null}
        {last ? (
          <form action={actions.finish}>
            {hidden(base)}
            <Button type="submit">{m.finish}</Button>
          </form>
        ) : (
          <form action={actions.move}>
            {hidden({ ...base, index: String(q.index + 1) })}
            <Button type="submit">{m.next}</Button>
          </form>
        )}
      </div>
    </div>
  );
}

/** After hand-in: the child's own answers with the feedback they were shown, and encouragement. */
export function PracticeSummary({
  attempt,
  lang,
}: {
  attempt: PracticeAttemptView;
  lang: string;
}) {
  const c = attempt.counts;
  const shown = (q: PracticeAttemptView["questions"][number], text: string) =>
    q.type === "true_false" ? trueFalseLabel(text, attempt.language) : text;
  return (
    <div className="flex flex-col gap-4" lang={lang}>
      {attempt.encouragement ? (
        <Alert variant="success">{attempt.encouragement}</Alert>
      ) : null}
      {attempt.teacherComment ? (
        <Alert variant="info" title={m.teacherComment}>
          {attempt.teacherComment}
        </Alert>
      ) : null}
      <p className="text-sm text-ink-muted">
        {fmt(m.summaryCounts, {
          understood: c.understood,
          review: c.toReview,
          again: c.notYet,
          blank: c.unanswered,
        })}
      </p>
      <ol className="flex flex-col gap-3">
        {attempt.questions.map((q) => (
          <li key={q.index} className={cn(cardClass, "flex flex-col gap-1")}>
            <p className="text-wrap-name whitespace-pre-line font-medium">
              {q.index + 1}. {q.prompt}
            </p>
            <Picture spec={q.picture} itemClassName="h-10 w-10" />
            <p>
              {m.yourAnswer}:{" "}
              <span className="text-wrap-name">
                {shown(q, q.response) || m.notAnswered}
              </span>
            </p>
            {q.outcome ? (
              <p className="text-sm font-semibold">{m.outcomes[q.outcome]}</p>
            ) : null}
            {q.feedback.map((f) => (
              <p key={`${f.source}-${f.text}`} className="text-sm">
                {f.text}
              </p>
            ))}
            {q.expectedAnswer ? (
              <p className="text-sm">
                {m.expected}:{" "}
                <span className="text-wrap-name">
                  {shown(q, q.expectedAnswer)}
                </span>
              </p>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
