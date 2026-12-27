"use client";
import { useRef, useState } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { shrinkPhoto } from "@/lib/shrink-photo";
import { messages } from "@/lib/messages";
import { Select } from "./carryon-forms";

const m = messages.carryon.promos.sources;
type Option = { value: string; label: string };

/** Forms for what promo Shorts may use (Phase 92). */
export function RemoveSourceForm({
  action,
  kind,
  id,
}: {
  action: FormAction;
  kind: "photo" | "opening" | "fee" | "topper";
  id: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.remove}
      pendingLabel={m.removing}
      variant="secondary"
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  );
}

function PhotoField() {
  const [problem, setProblem] = useState<string>();
  const latest = useRef(0);
  return (
    <FormField
      label={m.photoFile}
      hint={m.photoHint}
      name="photo"
      type="file"
      accept="image/*"
      required
      error={problem}
      onChange={async (e) => {
        const input = e.currentTarget;
        const file = input.files?.[0];
        const turn = ++latest.current;
        setProblem(undefined);
        if (!file) return;
        input.setCustomValidity(m.photoWorking);
        try {
          // 1920 pixels on the long side fills the height of a Short.
          const small = await shrinkPhoto(file, 2 * 1024 * 1024, [
            [1920, 0.85],
            [1920, 0.7],
            [1600, 0.7],
          ]);
          if (turn !== latest.current) return;
          const list = new DataTransfer();
          list.items.add(small);
          input.files = list.files;
        } catch {
          if (turn !== latest.current) return;
          input.value = "";
          setProblem(m.photoUnreadable);
        }
        input.setCustomValidity("");
      }}
    />
  );
}

export function AddPhotoForm({
  action,
  students,
}: {
  action: FormAction;
  students: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addPhoto}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <PhotoField />
          <Select
            label={m.subject}
            name="subject"
            defaultValue={fieldValue(state, "subject", "campus")}
            options={Object.entries(m.subjects).map(([value, label]) => ({
              value,
              label,
            }))}
            error={fieldError(state, "subject")}
          />
          <FormField
            label={m.description}
            hint={m.descriptionHint}
            name="description"
            required
            maxLength={120}
            defaultValue={fieldValue(state, "description", "")}
            error={fieldError(state, "description")}
          />
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium">{m.childrenLegend}</legend>
            {(
              [
                ["none", m.childrenNone],
                ["named", m.childrenNamed],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex min-h-11 items-center gap-3">
                <input
                  type="radio"
                  name="children"
                  value={value}
                  required
                  className="size-5"
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          {students.length ? (
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.students}</span>
              <span className="text-sm text-ink-muted">{m.studentsHint}</span>
              <select
                multiple
                name="studentIds"
                size={Math.min(8, students.length)}
                className="rounded-control border border-line-strong bg-surface p-2"
              >
                {students.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-sm text-ink-muted">{m.noStudents}</p>
          )}
        </>
      )}
    </ActionForm>
  );
}

export function AddOpeningForm({
  action,
  places,
  batches,
}: {
  action: FormAction;
  places: Option[];
  batches: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addOpening}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <Select
            label={m.place}
            name="place"
            defaultValue={fieldValue(state, "place", places[0]?.value ?? "")}
            options={places}
            error={fieldError(state, "place")}
          />
          {batches.length ? (
            <Select
              label={m.batch}
              name="batchId"
              defaultValue={fieldValue(state, "batchId", "")}
              options={[{ value: "", label: m.anyBatch }, ...batches]}
            />
          ) : null}
          {(
            [
              ["opensOn", m.opensOn, false],
              ["closesOn", m.closesOn, true],
              ["startsOn", m.startsOn, false],
            ] as const
          ).map(([name, label, required]) => (
            <FormField
              key={name}
              label={label}
              name={name}
              type="date"
              required={required}
              defaultValue={fieldValue(state, name, "")}
              error={fieldError(state, name)}
            />
          ))}
        </>
      )}
    </ActionForm>
  );
}

export function AddFeeForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addFee}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <FormField
            label={m.feeText}
            name="text"
            required
            maxLength={120}
            defaultValue={fieldValue(state, "text", "")}
            error={fieldError(state, "text")}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="isPublic" className="size-5" />
            <span>{m.feePublic}</span>
          </label>
        </>
      )}
    </ActionForm>
  );
}

export function FeePublicForm({
  action,
  id,
  isPublic,
}: {
  action: FormAction;
  id: string;
  isPublic: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={isPublic ? m.makePrivate : m.makePublic}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="isPublic" value={String(!isPublic)} />
    </ActionForm>
  );
}

export function AddTopperForm({
  action,
  students,
}: {
  action: FormAction;
  students: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addTopper}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <Select
            label={m.student}
            name="studentId"
            defaultValue={fieldValue(state, "studentId", "")}
            options={[{ value: "", label: m.chooseStudent }, ...students]}
            error={fieldError(state, "studentId")}
          />
          <FormField
            label={m.achievement}
            hint={m.achievementHint}
            name="achievement"
            required
            maxLength={80}
            defaultValue={fieldValue(state, "achievement", "")}
            error={fieldError(state, "achievement")}
          />
        </>
      )}
    </ActionForm>
  );
}
