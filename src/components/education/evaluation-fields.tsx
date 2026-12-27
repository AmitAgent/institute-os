import { IMPACT_MEASURES, type ImpactMeasure } from "@/lib/db/schema/impact";
import { messages } from "@/lib/messages";

const m = messages.impact;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** The fields of an evaluation (Phase 65). Design and windows are shown read-only once it has started. */
export function EvaluationFields({
  choices,
  value,
  started,
}: {
  choices: { key: string; label: string }[];
  value?: {
    title: string;
    question: string;
    design: "before_after" | "comparison";
    groups: string[];
    comparison: string[];
    measures: ImpactMeasure[];
    baselineFrom: string;
    baselineTo: string;
    followUpFrom: string;
    followUpTo: string;
  };
  started: boolean;
}) {
  const dates = [
    ["baselineFrom", m.baselineFrom],
    ["baselineTo", m.baselineTo],
    ["followUpFrom", m.followUpFrom],
    ["followUpTo", m.followUpTo],
  ] as const;
  return (
    <>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{m.titleField}</span>
        <input
          name="title"
          required
          maxLength={120}
          defaultValue={value?.title}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium">{m.question}</span>
        <textarea
          name="question"
          required
          maxLength={500}
          rows={2}
          defaultValue={value?.question}
          className="rounded-control border border-line-strong p-2 bg-surface"
        />
      </label>
      {started ? (
        <>
          <input type="hidden" name="design" value={value!.design} />
          {dates.map(([name]) => (
            <input key={name} type="hidden" name={name} value={value![name]} />
          ))}
        </>
      ) : (
        <>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium">{m.design}</legend>
            {(["before_after", "comparison"] as const).map((d) => (
              <label key={d} className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="design"
                  value={d}
                  defaultChecked={(value?.design ?? "before_after") === d}
                  className="h-5 w-5"
                />
                {m.designs[d]}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            {dates.map(([name, label]) => (
              <label key={name} className="flex flex-col gap-1">
                <span className="text-sm font-medium">{label}</span>
                <input
                  type="date"
                  name={name}
                  required
                  defaultValue={value?.[name]}
                  className={field}
                />
              </label>
            ))}
          </div>
        </>
      )}
      {(
        [
          ["groups", m.groups],
          ["comparison", m.comparison],
        ] as const
      ).map(([name, legend]) => (
        <fieldset key={name} className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{legend}</legend>
          {choices.map((c) => (
            <label key={c.key} className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name={name}
                value={c.key}
                defaultChecked={value?.[name].includes(c.key)}
                className="h-5 w-5"
              />
              {c.label}
            </label>
          ))}
        </fieldset>
      ))}
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium">{m.measures}</legend>
        {IMPACT_MEASURES.map((k) => (
          <label key={k} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="measures"
              value={k}
              defaultChecked={value?.measures.includes(k)}
              className="h-5 w-5"
            />
            {m.measureNames[k]}
          </label>
        ))}
      </fieldset>
    </>
  );
}
