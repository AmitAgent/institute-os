"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.results;
type Option = { value: string; label: string };

/** A one-button form with a required reason: publish a corrected version, withdraw a result. */
export function ReasonForm({
  action,
  hidden,
  label,
  pendingLabel,
  variant = "secondary",
}: {
  action: FormAction;
  hidden: Record<string, string>;
  label: string;
  pendingLabel: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={pendingLabel}
      variant={variant}
      className="flex max-w-xl flex-col items-start gap-2"
    >
      {(state) => (
        <>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <FormField
            label={m.reason}
            name="reason"
            required
            minLength={3}
            maxLength={300}
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Choose the classes or batches whose results to preview for sending. */
export function GroupPickForm({
  action,
  examId,
  groups,
}: {
  action: FormAction;
  examId: string;
  groups: (Option & { disabled: boolean })[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.preview}
      pendingLabel={m.previewing}
      variant="primary"
      className="flex flex-col items-start gap-3"
    >
      <input type="hidden" name="examId" value={examId} />
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{m.pickGroups}</legend>
        {groups.map((g) => (
          <label key={g.value} className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              name="groupKey"
              value={g.value}
              defaultChecked={!g.disabled}
              disabled={g.disabled}
              className="size-5"
            />
            <span>{g.label}</span>
          </label>
        ))}
      </fieldset>
    </ActionForm>
  );
}

const RULE_ROWS = 6;

/** The institute's result settings and up to six exceptions by program and exam type. */
export function ResultSettingsForm({
  action,
  initial,
  programs,
  categories,
}: {
  action: FormAction;
  initial: {
    showRanks: boolean;
    autoNotify: boolean;
    rules: {
      programId: string | null;
      category: string | null;
      autoNotify: boolean;
    }[];
  };
  programs: Option[];
  categories: Option[];
}) {
  const rows = Array.from({ length: RULE_ROWS }, (_, i) => initial.rules[i]);
  const select =
    "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base";
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveSettings}
      pendingLabel={m.savingSettings}
      className="flex max-w-3xl flex-col gap-4"
    >
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          name="showRanks"
          defaultChecked={initial.showRanks}
          className="size-5"
        />
        <span>{m.showRanks}</span>
      </label>
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          name="autoNotify"
          defaultChecked={initial.autoNotify}
          className="size-5"
        />
        <span>{m.autoNotify}</span>
      </label>
      <fieldset className="flex flex-col gap-3">
        <legend className="font-medium">{m.rulesHeading}</legend>
        <p className="text-sm text-ink-muted">{m.rulesIntro}</p>
        {rows.map((rule, i) => (
          <div key={i} className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              {m.ruleProgram}
              <select
                name={`ruleProgram${i}`}
                defaultValue={rule?.programId ?? ""}
                className={select}
              >
                <option value="">{m.ruleAny}</option>
                {programs.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {m.ruleCategory}
              <select
                name={`ruleCategory${i}`}
                defaultValue={rule?.category ?? ""}
                className={select}
              >
                <option value="">{m.ruleAny}</option>
                {categories.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              {m.ruleAuto}
              <select
                name={`ruleAuto${i}`}
                defaultValue={rule ? (rule.autoNotify ? "on" : "off") : ""}
                className={select}
              >
                <option value="">{m.ruleNone}</option>
                <option value="on">{m.ruleOn}</option>
                <option value="off">{m.ruleOff}</option>
              </select>
            </label>
          </div>
        ))}
      </fieldset>
    </ActionForm>
  );
}

export const RESULT_RULE_ROWS = RULE_ROWS;
