import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";

const m = messages.impact;

/** The anonymous scale form (Phase 65): one 1–5 radio group per question, plain HTML, works without script. */
export function FeedbackForm({
  action,
  formId,
  questions,
  comment,
}: {
  action: (form: FormData) => Promise<void>;
  formId: string;
  questions: readonly string[];
  comment: boolean;
}) {
  return (
    <form action={action} className="flex flex-col gap-5">
      <input type="hidden" name="formId" value={formId} />
      {questions.map((q, i) => (
        <fieldset key={q} className="flex flex-col gap-2">
          <input type="hidden" name={`q${i}_shown`} value="1" />
          <legend className="font-medium">{q}</legend>
          <div className="flex flex-wrap gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <label
                key={n}
                className="flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-control border border-line-strong bg-surface px-3 has-checked:border-brand has-checked:bg-brand-soft"
              >
                <input type="radio" name={`q${i}`} value={n} required />
                {n}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {comment ? (
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.comment}</span>
          <textarea
            name="comment"
            maxLength={300}
            rows={3}
            className="rounded-control border border-line-strong bg-surface p-2 text-base text-ink"
          />
        </label>
      ) : null}
      <Button type="submit" className="self-start">
        {m.send}
      </Button>
    </form>
  );
}
