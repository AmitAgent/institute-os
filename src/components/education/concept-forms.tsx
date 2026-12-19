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

const m = messages.concepts;
const r = messages.references;
type Option = { value: string; label: string };

const evidenceOptions = Object.entries(m.evidenceTypes).map(
  ([value, label]) => ({ value, label }),
);
const relationOptions = Object.entries(m.relationOptions).map(
  ([value, label]) => ({ value, label }),
);
const kindOptions = Object.entries(r.kinds).map(([value, label]) => ({
  value,
  label,
}));
const useOptions = Object.entries(r.uses)
  .filter(([value]) => value !== "teacher_authored")
  .map(([value, label]) => ({ value, label }));

/** A teacher writes an objective for a concept (Phase 60). */
export function ObjectiveForm({
  action,
  conceptId,
}: {
  action: FormAction;
  conceptId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addObjective}
      pendingLabel={m.adding}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="conceptId" value={conceptId} />
          <FormField
            label={m.statement}
            name="statement"
            maxLength={300}
            required
            defaultValue={fieldValue(state, "statement", "")}
            error={fieldError(state, "statement")}
          />
          <NativeSelect
            label={m.evidence}
            name="evidenceType"
            options={evidenceOptions}
            value={fieldValue(state, "evidenceType", "written")}
            error={fieldError(state, "evidenceType")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Accept (possibly edited) or reject one AI-suggested objective. */
export function ReviewObjectiveForm({
  action,
  conceptId,
  objectiveId,
  statement,
  evidenceType,
}: {
  action: FormAction;
  conceptId: string;
  objectiveId: string;
  statement: string;
  evidenceType: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ActionForm
        action={action}
        submitLabel={m.accept}
        pendingLabel={m.saving}
        className="flex flex-col gap-2"
      >
        {(state) => (
          <>
            <input type="hidden" name="conceptId" value={conceptId} />
            <input type="hidden" name="objectiveId" value={objectiveId} />
            <input type="hidden" name="decision" value="accept" />
            <FormField
              label={m.statement}
              name="statement"
              maxLength={300}
              defaultValue={fieldValue(state, "statement", statement)}
              error={fieldError(state, "statement")}
            />
            <NativeSelect
              label={m.evidence}
              name="evidenceType"
              options={evidenceOptions}
              value={fieldValue(state, "evidenceType", evidenceType)}
            />
          </>
        )}
      </ActionForm>
      <ActionForm
        action={action}
        submitLabel={m.reject}
        pendingLabel={m.saving}
        variant="secondary"
        className="flex flex-col gap-2"
      >
        <input type="hidden" name="conceptId" value={conceptId} />
        <input type="hidden" name="objectiveId" value={objectiveId} />
        <input type="hidden" name="decision" value="reject" />
      </ActionForm>
    </div>
  );
}

export function PrerequisiteForm({
  action,
  conceptId,
  candidates,
}: {
  action: FormAction;
  conceptId: string;
  candidates: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addPrerequisite}
      pendingLabel={m.adding}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="conceptId" value={conceptId} />
          <NativeSelect
            label={m.prerequisite}
            name="prerequisiteId"
            options={candidates}
            value={fieldValue(state, "prerequisiteId", "")}
            placeholder="—"
            error={fieldError(state, "prerequisiteId")}
          />
          <NativeSelect
            label={m.relationLabel}
            name="relation"
            options={relationOptions}
            value={fieldValue(state, "relation", "requires")}
          />
        </>
      )}
    </ActionForm>
  );
}

export type ReferenceDefaults = {
  kind: string;
  title: string;
  subjectId: string;
  board: string;
  edition: string;
  pageFrom: string;
  pageTo: string;
  url: string;
  learningItemId: string;
  excerpt: string;
  note: string;
};

const emptyReference: ReferenceDefaults = {
  kind: "textbook",
  title: "",
  subjectId: "",
  board: "",
  edition: "",
  pageFrom: "",
  pageTo: "",
  url: "",
  learningItemId: "",
  excerpt: "",
  note: "",
};

/** Create a reference, or change a draft (`referenceId` set; the kind is then fixed). */
export function ReferenceForm({
  action,
  subjects,
  items,
  referenceId,
  saved = emptyReference,
}: {
  action: FormAction;
  subjects: Option[];
  items: Option[];
  referenceId?: string;
  saved?: ReferenceDefaults;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={referenceId ? r.save : r.create}
      pendingLabel={r.creating}
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          {referenceId ? (
            <>
              <input type="hidden" name="referenceId" value={referenceId} />
              <input type="hidden" name="kind" value={saved.kind} />
            </>
          ) : (
            <NativeSelect
              label={r.kind}
              name="kind"
              options={kindOptions}
              value={fieldValue(state, "kind", saved.kind)}
              error={fieldError(state, "kind")}
            />
          )}
          <FormField
            label={r.titleLabel}
            name="title"
            maxLength={200}
            required
            defaultValue={fieldValue(state, "title", saved.title)}
            error={fieldError(state, "title")}
          />
          <NativeSelect
            label={r.subject}
            name="subjectId"
            options={subjects}
            value={fieldValue(state, "subjectId", saved.subjectId)}
            placeholder="—"
            required={false}
            error={fieldError(state, "subjectId")}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              label={r.board}
              name="board"
              maxLength={80}
              defaultValue={fieldValue(state, "board", saved.board)}
              error={fieldError(state, "board")}
            />
            <FormField
              label={r.edition}
              name="edition"
              maxLength={80}
              defaultValue={fieldValue(state, "edition", saved.edition)}
              error={fieldError(state, "edition")}
            />
            <FormField
              label={r.pageFrom}
              name="pageFrom"
              inputMode="numeric"
              maxLength={4}
              defaultValue={fieldValue(state, "pageFrom", saved.pageFrom)}
              error={fieldError(state, "pageFrom")}
            />
            <FormField
              label={r.pageTo}
              name="pageTo"
              inputMode="numeric"
              maxLength={4}
              defaultValue={fieldValue(state, "pageTo", saved.pageTo)}
              error={fieldError(state, "pageTo")}
            />
          </div>
          <FormField
            label={r.url}
            name="url"
            type="url"
            maxLength={500}
            defaultValue={fieldValue(state, "url", saved.url)}
            error={fieldError(state, "url")}
          />
          {items.length ? (
            <NativeSelect
              label={r.learningItem}
              name="learningItemId"
              options={items}
              value={fieldValue(state, "learningItemId", saved.learningItemId)}
              placeholder="—"
              required={false}
              error={fieldError(state, "learningItemId")}
            />
          ) : null}
          <TextArea
            state={state}
            label={r.excerpt}
            hint={r.excerptHint}
            name="excerpt"
            saved={saved.excerpt}
            rows={4}
            maxLength={4000}
          />
          <TextArea
            state={state}
            label={r.note}
            name="note"
            saved={saved.note}
            rows={2}
            maxLength={1000}
          />
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" name="ownWork" className="h-5 w-5" />
            {r.ownWork}
          </label>
          {fieldError(state, "ownWork") ? (
            <p className="text-sm text-red-800">
              {fieldError(state, "ownWork")}
            </p>
          ) : null}
        </>
      )}
    </ActionForm>
  );
}

export function AuthoriseForm({
  action,
  referenceId,
}: {
  action: FormAction;
  referenceId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={r.authorise}
      pendingLabel={r.authorising}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="referenceId" value={referenceId} />
          <p className="text-sm text-slate-700">{r.authoriseHint}</p>
          <NativeSelect
            label={r.use}
            name="use"
            options={useOptions}
            value={fieldValue(state, "use", "")}
            placeholder="—"
            error={fieldError(state, "use")}
          />
        </>
      )}
    </ActionForm>
  );
}
