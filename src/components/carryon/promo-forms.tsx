"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import { Select, TextArea } from "./carryon-forms";

const m = messages.carryon.promos;
const fill = (text: string, number: number) =>
  text.replace("{number}", String(number));

/** Promo Shorts forms (Phase 92). Each posts plain values; the services check everything. */
export function PromoButton({
  action,
  id,
  label,
  pending,
  variant = "secondary",
}: {
  action: FormAction;
  id: string;
  label: string;
  pending: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={pending}
      variant={variant}
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  );
}

export function PromoSwitchForm({
  action,
  enabled,
}: {
  action: FormAction;
  enabled: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={enabled ? m.switchOff : m.switchOn}
      pendingLabel={m.switching}
      variant={enabled ? "secondary" : "primary"}
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="enabled" value={String(!enabled)} />
    </ActionForm>
  );
}

export function PromoScheduleForm({
  action,
  current,
}: {
  action: FormAction;
  current: {
    frequency: "daily" | "weekly";
    weekday: number;
    time: string;
    language: "hi" | "en" | "hinglish";
  };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveSchedule}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <Select
            label={m.frequency}
            name="frequency"
            defaultValue={fieldValue(state, "frequency", current.frequency)}
            options={Object.entries(m.frequencies).map(([value, label]) => ({
              value,
              label,
            }))}
            error={fieldError(state, "frequency")}
          />
          <Select
            label={m.weekday}
            name="weekday"
            defaultValue={fieldValue(state, "weekday", String(current.weekday))}
            options={m.weekdays.map((label, i) => ({
              value: String(i + 1),
              label,
            }))}
            error={fieldError(state, "weekday")}
          />
          <FormField
            label={m.time}
            name="time"
            type="time"
            required
            defaultValue={fieldValue(state, "time", current.time)}
            error={fieldError(state, "time")}
          />
          <Select
            label={m.language}
            name="language"
            defaultValue={fieldValue(state, "language", current.language)}
            options={Object.entries(m.languages).map(([value, label]) => ({
              value,
              label,
            }))}
            error={fieldError(state, "language")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function MakePromoForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.make}
      pendingLabel={m.making}
      className="flex flex-col items-start gap-2"
    />
  );
}

type Words = {
  title: string;
  description: string;
  scenes: { heading: string; caption: string }[];
};

export function EditPromoForm({
  action,
  id,
  version,
  words,
}: {
  action: FormAction;
  id: string;
  version: number;
  words: Words;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveEdit}
      pendingLabel={m.saving}
      variant="secondary"
    >
      {(state) => (
        <>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="version" value={version} />
          <p className="text-sm text-slate-700">{m.editHint}</p>
          {fieldError(state, "scenes") ? (
            <p className="text-sm font-medium text-red-800">
              {fieldError(state, "scenes")}
            </p>
          ) : null}
          {words.scenes.map((scene, i) => (
            <div key={i} className="grid gap-3 sm:grid-cols-2">
              <FormField
                label={fill(m.sceneHeading, i + 1)}
                name={`heading-${i}`}
                required
                maxLength={48}
                defaultValue={fieldValue(state, `heading-${i}`, scene.heading)}
              />
              <FormField
                label={fill(m.sceneCaption, i + 1)}
                name={`caption-${i}`}
                required
                maxLength={110}
                defaultValue={fieldValue(state, `caption-${i}`, scene.caption)}
              />
            </div>
          ))}
          <FormField
            label={m.videoTitle}
            name="title"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "title", words.title)}
            error={fieldError(state, "title")}
          />
          <TextArea
            state={state}
            label={m.description}
            name="description"
            saved={words.description}
            rows={6}
            maxLength={5000}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ApprovePromoForm({
  action,
  id,
  version,
}: {
  action: FormAction;
  id: string;
  version: number;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.approve}
      pendingLabel={m.approving}
      className="flex flex-col items-start gap-2"
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" name="watched" required className="size-5" />
        <span>{m.approveTick}</span>
      </label>
    </ActionForm>
  );
}

export function UploadPromoForm({
  action,
  id,
}: {
  action: FormAction;
  id: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.upload}
      pendingLabel={m.uploading}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="id" value={id} />
          <Select
            label={m.privacy}
            name="privacy"
            defaultValue={fieldValue(state, "privacy", "private")}
            options={Object.entries(m.privacies).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="confirmPublic" className="size-5" />
            <span>{m.confirmPublic}</span>
          </label>
        </>
      )}
    </ActionForm>
  );
}
