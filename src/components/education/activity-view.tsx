import { messages } from "@/lib/messages";
import type { ActivityContent } from "@/modules/education/activity-content";
import { Picture } from "./picture";

const m = messages.activities;

/**
 * An activity's content as readable HTML (Phase 61). With `answers` (teacher), each question shows its expected
 * answer or rubric and the feedback; without, a student sees questions, options and hints only.
 */
export function ActivityContentView({
  content,
  answers,
  lang,
}: {
  content: ActivityContent;
  answers: boolean;
  lang: string;
}) {
  return (
    <div lang={lang} className="flex flex-col gap-3">
      {content.text ? (
        <p className="whitespace-pre-wrap">{content.text}</p>
      ) : null}
      {content.points?.length ? (
        <ul className="list-disc pl-6">
          {content.points.map((p, i) => (
            <li key={i}>{p.text}</li>
          ))}
        </ul>
      ) : null}
      {content.steps?.length ? (
        <ol className="list-decimal pl-6">
          {content.steps.map((s, i) => (
            <li key={i}>{s.text}</li>
          ))}
        </ol>
      ) : null}
      {content.answer ? (
        <p className="font-medium">
          {m.answer}: {content.answer}
        </p>
      ) : null}
      {content.labels?.length ? (
        <ul className="list-disc pl-6">
          {content.labels.map((l, i) => (
            <li key={i}>{l.text}</li>
          ))}
        </ul>
      ) : null}
      {content.materials?.length ? (
        <p className="text-sm text-slate-700">
          {m.youNeed.replace("{list}", content.materials.join(", "))}
        </p>
      ) : null}
      {content.questions?.length ? (
        <ol className="flex list-decimal flex-col gap-3 pl-6">
          {content.questions.map((q, i) => (
            <li key={i} className="flex flex-col gap-1">
              <span className="font-medium">{q.prompt}</span>
              <Picture spec={q.picture} itemClassName="h-12 w-12" />
              {q.options.length ? (
                <ul className="pl-2">
                  {q.options.map((o, j) => (
                    <li key={j}>
                      {String.fromCharCode(65 + j)}. {o}
                      <Picture
                        spec={q.optionPictures?.[j]}
                        itemClassName="h-12 w-12"
                      />
                    </li>
                  ))}
                </ul>
              ) : null}
              {q.hint ? (
                <span className="text-sm text-slate-700">
                  {m.hint}: {q.hint}
                </span>
              ) : null}
              {answers ? (
                <span className="text-sm">
                  {q.answer
                    ? `${m.answer}: ${q.answer}`
                    : `${m.rubric}: ${q.rubric}`}
                  <br />
                  {m.feedback}: {q.feedback}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
