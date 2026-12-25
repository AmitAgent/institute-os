"use client";
import { NativeSelect } from "@/components/attendance/attendance-forms";
import { TextArea } from "@/components/carryon/carryon-forms";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.activities;
type Option = { value: string; label: string };
const typeOptions = Object.entries(m.types).map(([value, label]) => ({
  value,
  label,
}));
const languageOptions = Object.entries(m.languages).map(([value, label]) => ({
  value,
  label,
}));

/** A teacher writes an activity (Phase 61). The concept is chosen first, so its objectives can be offered. */
export function ActivityForm({
  action,
  conceptId,
  objectives,
  bands,
  templateId,
  type = "question_set",
  body = "",
  title = "",
  language = "en",
}: {
  action: FormAction;
  conceptId: string;
  objectives: Option[];
  bands: Option[];
  templateId?: string;
  type?: string;
  body?: string;
  title?: string;
  language?: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.create}
      pendingLabel={m.creating}
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="conceptId" value={conceptId} />
          {templateId ? (
            <input type="hidden" name="templateId" value={templateId} />
          ) : null}
          <NativeSelect
            label={m.type}
            name="type"
            options={typeOptions}
            value={fieldValue(state, "type", type)}
            error={fieldError(state, "type")}
          />
          <NativeSelect
            label={m.band}
            name="bandId"
            options={bands}
            value={fieldValue(state, "bandId", "")}
            placeholder="—"
            error={fieldError(state, "bandId")}
          />
          <NativeSelect
            label={m.language}
            name="language"
            options={languageOptions}
            value={fieldValue(state, "language", language)}
            error={fieldError(state, "language")}
          />
          {objectives.length ? (
            <NativeSelect
              label={m.objective}
              name="objectiveId"
              options={objectives}
              value={fieldValue(state, "objectiveId", "")}
              placeholder="—"
              required={false}
              error={fieldError(state, "objectiveId")}
            />
          ) : null}
          <FormField
            label={m.titleLabel}
            name="title"
            maxLength={150}
            required
            defaultValue={fieldValue(state, "title", title)}
            error={fieldError(state, "title")}
          />
          <TextArea
            state={state}
            label={m.body}
            hint={m.bodyHint}
            name="body"
            saved={body}
            rows={14}
            maxLength={20000}
          />
        </>
      )}
    </ActionForm>
  );
}

export function EditActivityForm({
  action,
  activityId,
  title,
  language,
  objectiveId,
  objectives,
  body,
  offlineAlternative,
}: {
  action: FormAction;
  activityId: string;
  title: string;
  language: string;
  objectiveId: string | null;
  objectives: Option[];
  body: string;
  offlineAlternative: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.saving}
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="activityId" value={activityId} />
          <FormField
            label={m.titleLabel}
            name="title"
            maxLength={150}
            required
            defaultValue={fieldValue(state, "title", title)}
            error={fieldError(state, "title")}
          />
          <NativeSelect
            label={m.language}
            name="language"
            options={languageOptions}
            value={fieldValue(state, "language", language)}
          />
          {objectives.length ? (
            <NativeSelect
              label={m.objective}
              name="objectiveId"
              options={objectives}
              value={fieldValue(state, "objectiveId", objectiveId ?? "")}
              placeholder="—"
              required={false}
            />
          ) : null}
          <TextArea
            state={state}
            label={m.body}
            hint={m.bodyHint}
            name="body"
            saved={body}
            rows={16}
            maxLength={20000}
          />
          <TextArea
            state={state}
            label={m.offline}
            hint={m.offlineHint}
            name="offlineAlternative"
            saved={offlineAlternative}
            rows={2}
            maxLength={400}
          />
        </>
      )}
    </ActionForm>
  );
}

export function DraftActivityForm({
  action,
  conceptId,
  objectives,
  bands,
  references,
}: {
  action: FormAction;
  conceptId: string;
  objectives: Option[];
  bands: Option[];
  references: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.draftAi}
      pendingLabel={m.drafting}
      variant="secondary"
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="conceptId" value={conceptId} />
          <p className="text-sm text-slate-700">{m.draftAiHint}</p>
          <NativeSelect
            label={m.type}
            name="type"
            options={typeOptions}
            value={fieldValue(state, "type", "question_set")}
          />
          <NativeSelect
            label={m.band}
            name="bandId"
            options={bands}
            value={fieldValue(state, "bandId", "")}
            placeholder="—"
            error={fieldError(state, "bandId")}
          />
          <NativeSelect
            label={m.language}
            name="language"
            options={languageOptions}
            value={fieldValue(state, "language", "en")}
          />
          {objectives.length ? (
            <NativeSelect
              label={m.objective}
              name="objectiveId"
              options={objectives}
              value={fieldValue(state, "objectiveId", "")}
              placeholder="—"
              required={false}
            />
          ) : null}
          {references.length ? (
            <fieldset className="flex flex-col gap-1">
              <legend className="text-sm font-medium">{m.references}</legend>
              {references.map((r) => (
                <label
                  key={r.value}
                  className="flex min-h-11 items-center gap-3"
                >
                  <input
                    type="checkbox"
                    name="referenceIds"
                    value={r.value}
                    className="h-5 w-5"
                  />
                  {r.label}
                </label>
              ))}
            </fieldset>
          ) : null}
        </>
      )}
    </ActionForm>
  );
}

export function AssignForm({
  action,
  activityId,
  groups,
}: {
  action: FormAction;
  activityId: string;
  groups: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.assign}
      pendingLabel={m.assigning}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="activityId" value={activityId} />
          <NativeSelect
            label={m.groupChoose}
            name="groupKey"
            options={groups}
            value={fieldValue(state, "groupKey", "")}
            placeholder="—"
            error={fieldError(state, "groupKey")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function TemplateForm({
  action,
  type,
  body,
}: {
  action: FormAction;
  type: string;
  body: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveTemplate}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="type" value={type} />
          <input type="hidden" name="body" value={body} />
          <FormField
            label={m.templateName}
            name="name"
            maxLength={100}
            required
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function BandTypesForm({
  action,
  bandId,
  types,
}: {
  action: FormAction;
  bandId: string;
  types: string[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveTypes}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-col gap-1"
    >
      <input type="hidden" name="bandId" value={bandId} />
      <div className="flex flex-wrap gap-x-4">
        {Object.entries(m.questionTypes).map(([value, label]) => (
          <label key={value} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="types"
              value={value}
              defaultChecked={types.includes(value)}
              className="h-5 w-5"
            />
            {label}
          </label>
        ))}
      </div>
    </ActionForm>
  );
}

export function NewBandForm({ action }: { action: FormAction }) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addBand}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <FormField
            label={m.bandName}
            name="name"
            maxLength={60}
            required
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <div className="grid grid-cols-2 gap-3">
            <FormField
              label={m.minAge}
              name="minAge"
              inputMode="numeric"
              maxLength={2}
              required
              defaultValue={fieldValue(state, "minAge", "")}
              error={fieldError(state, "minAge")}
            />
            <FormField
              label={m.maxAge}
              name="maxAge"
              inputMode="numeric"
              maxLength={2}
              required
              defaultValue={fieldValue(state, "maxAge", "")}
              error={fieldError(state, "maxAge")}
            />
          </div>
          <div className="flex flex-wrap gap-x-4">
            {Object.entries(m.questionTypes).map(([value, label]) => (
              <label key={value} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  name="types"
                  value={value}
                  defaultChecked
                  className="h-5 w-5"
                />
                {label}
              </label>
            ))}
          </div>
        </>
      )}
    </ActionForm>
  );
}

export function GroupBandForm({
  action,
  groupKey,
  label,
  bandId,
  bands,
}: {
  action: FormAction;
  groupKey: string;
  label: string;
  bandId: string | null;
  bands: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.setBand}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-2"
    >
      <input type="hidden" name="groupKey" value={groupKey} />
      <NativeSelect
        label={label}
        name="bandId"
        options={bands}
        value={bandId ?? ""}
        placeholder={m.noBand}
      />
    </ActionForm>
  );
}
