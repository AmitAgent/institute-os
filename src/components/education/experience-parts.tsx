import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import type { ReflectionPrompt } from "@/lib/db/schema/student-experience";

/** Interests and reflections (Phase 72, ADR-0077): plain forms, usable on a slow phone and without JavaScript. */
const m = messages.experience;
type FormAction = (form: FormData) => Promise<void>;

const Hidden = ({ values }: { values: Record<string, string> }) =>
  Object.entries(values).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));

export function InterestsPanel({
  interests,
  intro,
  prompt,
  add,
  remove,
  extra = {},
}: {
  interests: { id: string; interest: string; addedBy: string }[];
  intro: string;
  prompt?: string | null;
  add: FormAction;
  remove: FormAction;
  extra?: Record<string, string>;
}) {
  return (
    <Card id="interests" title={m.interests.title} description={intro}>
      {prompt ? (
        <p>{m.interests.prompt.replace("{interest}", prompt)}</p>
      ) : null}
      {interests.length === 0 ? (
        <p className="text-sm">{m.interests.none}</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {interests.map((i) => (
            <li
              key={i.id}
              className="flex items-center gap-2 rounded-control border border-line px-2"
            >
              <span className="text-wrap-name">
                {i.interest}
                {i.addedBy === "guardian" ? (
                  <span className="text-sm text-ink-muted">
                    {" "}
                    ({m.interests.byGuardian})
                  </span>
                ) : null}
              </span>
              <form action={remove}>
                <Hidden values={{ ...extra, interestId: i.id }} />
                <button
                  type="submit"
                  className="min-h-11 px-2 font-medium text-brand underline underline-offset-4"
                >
                  {m.interests.delete}
                  <span className="sr-only"> {i.interest}</span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      <form action={add} className="flex flex-wrap items-end gap-2">
        <Hidden values={extra} />
        <label className="flex flex-col gap-1 text-sm">
          {m.interests.label}
          <Input name="interest" maxLength={40} required />
        </label>
        <Button type="submit" variant="secondary">
          {m.interests.add}
        </Button>
      </form>
    </Card>
  );
}

export function ReflectionPanel({
  attemptId,
  prompts,
  answers,
  save,
  remove,
}: {
  attemptId: string;
  prompts: ReflectionPrompt[];
  answers: Partial<Record<ReflectionPrompt, string>> | null;
  save: FormAction;
  remove: FormAction;
}) {
  return (
    <Card id="reflect" title={m.reflect.title} description={m.reflect.intro}>
      <form action={save} className="flex flex-col gap-3">
        <input type="hidden" name="attemptId" value={attemptId} />
        {prompts.map((p) => (
          <label key={p} className="flex flex-col gap-1">
            {m.reflect[p]}
            <textarea
              name={p}
              rows={2}
              maxLength={300}
              defaultValue={answers?.[p] ?? ""}
              className="rounded-control border border-line-strong bg-surface p-2 text-base text-ink"
            />
          </label>
        ))}
        <Button type="submit" variant="secondary" className="self-start">
          {m.reflect.save}
        </Button>
      </form>
      {answers ? (
        <form action={remove}>
          <input type="hidden" name="attemptId" value={attemptId} />
          <Button type="submit" variant="secondary" className="self-start">
            {m.reflect.delete}
          </Button>
        </form>
      ) : null}
    </Card>
  );
}
