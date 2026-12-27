"use client";
import { useActionState, useId } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";

const m = messages.academics.promotion;

type Chosen = { targetSectionId: string; enrollmentIds: string[] };

export type PromotionState =
  | { step: "choose"; chosen?: Chosen; error?: string }
  | {
      step: "preview";
      chosen: Chosen;
      from: string;
      to: string;
      promote: string[];
      alreadyPlaced: string[];
      unticked: string[];
      gone: number;
    }
  | { step: "done"; message: string };

type PromotionAction = (
  state: PromotionState,
  form: FormData,
) => Promise<PromotionState>;

function Names({ label, names }: { label: string; names: string[] }) {
  return (
    <div>
      <p className="font-medium">
        {label}: {names.length}
      </p>
      {names.length ? (
        <p className="text-wrap-name text-sm text-ink-muted">
          {names.join(", ")}
        </p>
      ) : null}
    </div>
  );
}

/** Choose the target and the students, then a preview with counts, then confirm. */
export function PromotionForm({
  action,
  sectionId,
  targets,
  students,
  warning,
}: {
  action: PromotionAction;
  sectionId: string;
  targets: { year: string; sections: { value: string; label: string }[] }[];
  students: { enrollmentId: string; name: string; detail: string | null }[];
  warning: string;
}) {
  const [state, formAction, pending] = useActionState(action, {
    step: "choose",
  });
  const selectId = useId();

  if (state.step === "done")
    return <Alert variant="success">{state.message}</Alert>;

  if (state.step === "preview") {
    const nothing = state.promote.length + state.alreadyPlaced.length === 0;
    return (
      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="sectionId" value={sectionId} />
        <input
          type="hidden"
          name="targetSectionId"
          value={state.chosen.targetSectionId}
        />
        {state.chosen.enrollmentIds.map((id) => (
          <input key={id} type="hidden" name="enrollmentId" value={id} />
        ))}
        <h2 className="text-lg font-semibold">{m.previewHeading}</h2>
        <p className="text-wrap-name text-lg">
          {m.fromTo.replace("{from}", state.from).replace("{to}", state.to)}
        </p>
        <Names label={m.willPromote} names={state.promote} />
        {state.alreadyPlaced.length ? (
          <Names label={m.alreadyPlaced} names={state.alreadyPlaced} />
        ) : null}
        <Names label={m.unticked} names={state.unticked} />
        {state.gone ? <p>{fill(m.gone, { count: state.gone })}</p> : null}
        <Alert variant="warning">{warning}</Alert>
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            name="intent"
            value="confirm"
            disabled={pending || nothing}
          >
            {pending ? m.working : m.confirm}
          </Button>
          <Button
            type="submit"
            name="intent"
            value="back"
            variant="secondary"
            disabled={pending}
          >
            {m.change}
          </Button>
        </div>
      </form>
    );
  }

  const ticked = state.chosen ? new Set(state.chosen.enrollmentIds) : null;
  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error ? <Alert variant="error">{state.error}</Alert> : null}
      <Alert variant="warning">{warning}</Alert>
      <input type="hidden" name="sectionId" value={sectionId} />
      <div className="flex flex-col gap-1">
        <label htmlFor={selectId} className="text-sm font-medium">
          {m.target}
        </label>
        <select
          id={selectId}
          name="targetSectionId"
          required
          defaultValue={state.chosen?.targetSectionId ?? ""}
          className="min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
        >
          <option value="">{m.chooseTarget}</option>
          {targets.map((group) => (
            <optgroup key={group.year} label={group.year}>
              {group.sections.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="font-medium">{m.students}</legend>
        <p className="text-sm text-ink-muted">{m.studentsHint}</p>
        {students.map((s) => (
          <label
            key={s.enrollmentId}
            className="flex min-h-11 items-center gap-3"
          >
            <input
              type="checkbox"
              name="enrollmentId"
              value={s.enrollmentId}
              defaultChecked={ticked ? ticked.has(s.enrollmentId) : true}
              className="size-5"
            />
            <span className="text-wrap-name">
              {s.name}
              {s.detail ? (
                <span className="text-ink-muted"> · {s.detail}</span>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>
      <Button
        type="submit"
        name="intent"
        value="preview"
        className="self-start"
        disabled={pending}
      >
        {pending ? m.working : m.preview}
      </Button>
    </form>
  );
}
