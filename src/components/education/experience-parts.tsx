import { messages } from "@/lib/messages";
import type { ReflectionPrompt } from "@/lib/db/schema/student-experience";

/** Interests and reflections (Phase 72, ADR-0077): plain forms, usable on a slow phone and without JavaScript. */
const m = messages.experience;
const field = "min-h-11 rounded-md border border-slate-400 px-2";
const button =
  "min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium";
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
    <section aria-labelledby="interests" className="flex flex-col gap-3">
      <h2 id="interests" className="text-xl font-semibold">
        {m.interests.title}
      </h2>
      <p className="text-sm text-slate-700">{intro}</p>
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
              className="flex items-center gap-2 rounded-md border border-slate-300 px-2"
            >
              <span className="text-wrap-name">
                {i.interest}
                {i.addedBy === "guardian" ? (
                  <span className="text-sm text-slate-700">
                    {" "}
                    ({m.interests.byGuardian})
                  </span>
                ) : null}
              </span>
              <form action={remove}>
                <Hidden values={{ ...extra, interestId: i.id }} />
                <button type="submit" className="min-h-11 px-2 underline">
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
          <input name="interest" maxLength={40} required className={field} />
        </label>
        <button type="submit" className={button}>
          {m.interests.add}
        </button>
      </form>
    </section>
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
    <section
      aria-labelledby="reflect"
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id="reflect" className="text-xl font-semibold">
        {m.reflect.title}
      </h2>
      <p className="text-sm text-slate-700">{m.reflect.intro}</p>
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
              className="rounded-md border border-slate-400 p-2"
            />
          </label>
        ))}
        <button type="submit" className={button}>
          {m.reflect.save}
        </button>
      </form>
      {answers ? (
        <form action={remove}>
          <input type="hidden" name="attemptId" value={attemptId} />
          <button type="submit" className={button}>
            {m.reflect.delete}
          </button>
        </form>
      ) : null}
    </section>
  );
}
