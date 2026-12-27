"use client";
import { buttonClass } from "@/components/ui/button";
import { useEffect, useRef, useState } from "react";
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
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.lessons;
type Option = { value: string; label: string };

const languageOptions = Object.entries(m.languages).map(([value, label]) => ({
  value,
  label,
}));

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }>> & {
          length: number;
        };
      }) => void)
    | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

/**
 * The note box, with “Speak instead” only where the browser has its own speech-to-text. The words go into the box;
 * no audio is sent to Institute OS (the browser's own speech service handles it, as its settings say).
 */
function NoteBox({
  state,
  saved,
  language,
}: {
  state: FormState;
  saved: string;
  language: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const recogniser = useRef<SpeechRecognitionLike | null>(null);
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
  }, []);
  const toggle = () => {
    if (listening) {
      recogniser.current?.stop();
      return;
    }
    const w = window as unknown as Record<
      string,
      new () => SpeechRecognitionLike
    >;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = language === "en" ? "en-IN" : "hi-IN";
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (event) => {
      const last = event.results[event.results.length - 1];
      const words = last?.[0]?.transcript?.trim();
      if (words && ref.current)
        ref.current.value =
          `${ref.current.value}${ref.current.value ? " " : ""}${words}`.slice(
            0,
            2000,
          );
    };
    r.onend = () => setListening(false);
    recogniser.current = r;
    r.start();
    setListening(true);
  };
  const error = fieldError(state, "note");
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="lesson-note" className="text-sm font-medium text-ink">
        {m.note}
      </label>
      <p className="text-sm text-ink-muted">{m.noteHint}</p>
      <textarea
        id="lesson-note"
        ref={ref}
        name="note"
        rows={4}
        maxLength={2000}
        required
        defaultValue={fieldValue(state, "note", saved)}
        aria-invalid={error ? true : undefined}
        className="rounded-control border border-line-strong bg-surface p-3 text-base"
      />
      {error ? <span className="text-sm text-danger">{error}</span> : null}
      {supported ? (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={toggle}
            aria-pressed={listening}
            className={buttonClass("secondary", "self-start")}
          >
            {listening ? m.listening : m.speak}
          </button>
          <span className="text-xs text-ink-muted">{m.speakHint}</span>
        </div>
      ) : null}
    </div>
  );
}

/** The 30-second entry: a period (or a class and subject), the note, optional concepts. */
export function RecordLessonForm({
  action,
  slot,
  pairs,
  units,
  today,
  minDay,
}: {
  action: FormAction;
  slot: {
    slotId: string;
    groupKey: string;
    subjectId: string;
    label: string;
  } | null;
  pairs: Option[];
  units: Option[];
  today: string;
  minDay: string;
}) {
  const [language, setLanguage] = useState("hinglish");
  return (
    <ActionForm
      action={action}
      submitLabel={m.save}
      pendingLabel={m.saving}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          {slot ? (
            <>
              <input type="hidden" name="slotId" value={slot.slotId} />
              <input type="hidden" name="groupKey" value={slot.groupKey} />
              <input type="hidden" name="subjectId" value={slot.subjectId} />
              <p className="font-medium">
                {m.period}: {slot.label}
              </p>
            </>
          ) : (
            <NativeSelect
              label={m.groupSubject}
              name="pair"
              options={pairs}
              placeholder={m.choose}
              value={fieldValue(state, "pair", "")}
              error={fieldError(state, "groupKey")}
            />
          )}
          <FormField
            label={m.taughtOn}
            name="taughtOn"
            type="date"
            min={minDay}
            max={today}
            defaultValue={fieldValue(state, "taughtOn", today)}
            error={fieldError(state, "taughtOn")}
          />
          {units.length ? (
            <NativeSelect
              label={m.unit}
              name="unitId"
              options={units}
              placeholder={m.noUnit}
              required={false}
              value={fieldValue(state, "unitId", "")}
            />
          ) : null}
          <div className="flex flex-col gap-1">
            <label htmlFor="lesson-language" className="text-sm font-medium">
              {m.language}
            </label>
            <select
              id="lesson-language"
              name="language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="min-h-11 rounded-control border border-line-strong bg-surface px-3"
            >
              {languageOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <NoteBox state={state} saved="" language={language} />
          <TextArea
            state={state}
            label={m.conceptsLabel}
            name="concepts"
            saved=""
            rows={3}
            maxLength={1600}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Edit a draft's note, language and unit. */
export function DraftForm({
  action,
  recordId,
  note,
  language,
  unitId,
  units,
}: {
  action: FormAction;
  recordId: string;
  note: string;
  language: string;
  unitId: string | null;
  units: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveDraft}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="recordId" value={recordId} />
          <NoteBox state={state} saved={note} language={language} />
          <NativeSelect
            label={m.language}
            name="language"
            options={languageOptions}
            value={fieldValue(state, "language", language)}
          />
          <NativeSelect
            label={m.unit}
            name="unitId"
            options={units}
            placeholder={m.noUnit}
            required={false}
            value={fieldValue(state, "unitId", unitId ?? "")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function AddConceptsForm({
  action,
  recordId,
}: {
  action: FormAction;
  recordId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addConcepts}
      pendingLabel={m.adding}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="recordId" value={recordId} />
          <TextArea
            state={state}
            label={m.conceptsLabel}
            name="concepts"
            saved=""
            rows={2}
            maxLength={1600}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Accept (with edits) or reject one AI suggestion. */
export function ReviewConceptForm({
  action,
  recordId,
  conceptId,
  title,
  description,
}: {
  action: FormAction;
  recordId: string;
  conceptId: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ActionForm
        action={action}
        submitLabel={m.accept}
        pendingLabel={m.accepting}
        className="flex flex-col gap-2"
      >
        {(state) => (
          <>
            <input type="hidden" name="recordId" value={recordId} />
            <input type="hidden" name="conceptId" value={conceptId} />
            <input type="hidden" name="decision" value="accept" />
            <FormField
              label={m.conceptTitle}
              name="title"
              maxLength={150}
              defaultValue={fieldValue(state, "title", title)}
              error={fieldError(state, "title")}
            />
            <FormField
              label={m.conceptDescription}
              name="description"
              maxLength={500}
              defaultValue={fieldValue(state, "description", description)}
            />
          </>
        )}
      </ActionForm>
      <ActionForm
        action={action}
        submitLabel={m.reject}
        pendingLabel={m.accepting}
        variant="secondary"
        className="flex flex-col"
      >
        <input type="hidden" name="recordId" value={recordId} />
        <input type="hidden" name="conceptId" value={conceptId} />
        <input type="hidden" name="decision" value="reject" />
      </ActionForm>
    </div>
  );
}

/** A button-only form with hidden values (remove a concept, structure the note). */
export function ButtonForm({
  action,
  label,
  pending,
  values,
  variant = "secondary",
}: {
  action: FormAction;
  label: string;
  pending: string;
  values: Record<string, string>;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={pending}
      variant={variant}
      className="flex flex-col gap-2"
    >
      {Object.entries(values).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </ActionForm>
  );
}

export function ConfirmLessonForm({
  action,
  recordId,
  hasUnit,
}: {
  action: FormAction;
  recordId: string;
  hasUnit: boolean;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.confirm}
      pendingLabel={m.confirming}
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="recordId" value={recordId} />
      {hasUnit ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{m.progressQuestion}</legend>
          {(
            [
              ["none", m.progressNone],
              ["in_progress", m.progressInProgress],
              ["completed", m.progressCompleted],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="progress"
                value={value}
                defaultChecked={value === "none"}
              />
              {label}
            </label>
          ))}
        </fieldset>
      ) : null}
    </ActionForm>
  );
}

export function CorrectLessonForm({
  action,
  recordId,
  note,
  language,
  unitId,
  units,
  concepts,
}: {
  action: FormAction;
  recordId: string;
  note: string;
  language: string;
  unitId: string | null;
  units: Option[];
  concepts: string[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.correct}
      pendingLabel={m.correcting}
      variant="secondary"
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="recordId" value={recordId} />
          <NoteBox state={state} saved={note} language={language} />
          <NativeSelect
            label={m.language}
            name="language"
            options={languageOptions}
            value={fieldValue(state, "language", language)}
          />
          <NativeSelect
            label={m.unit}
            name="unitId"
            options={units}
            placeholder={m.noUnit}
            required={false}
            value={fieldValue(state, "unitId", unitId ?? "")}
          />
          <TextArea
            state={state}
            label={m.conceptsLabel}
            name="concepts"
            saved={concepts.join("\n")}
            rows={3}
            maxLength={1600}
          />
          <FormField
            label={m.reason}
            name="reason"
            maxLength={300}
            required
            defaultValue={fieldValue(state, "reason", "")}
            error={fieldError(state, "reason")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ReviewLessonForm({
  action,
  recordId,
}: {
  action: FormAction;
  recordId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.review}
      pendingLabel={m.reviewing}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="recordId" value={recordId} />
          <FormField
            label={m.reviewNote}
            name="note"
            maxLength={500}
            defaultValue={fieldValue(state, "note", "")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Attach a published reference (and optional pages) to an accepted concept (Phase 60). */
export function AttachReferenceForm({
  action,
  recordId,
  lessonConceptId,
  references,
}: {
  action: FormAction;
  recordId: string;
  lessonConceptId: string;
  references: { value: string; label: string }[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.attach}
      pendingLabel={m.attaching}
      variant="secondary"
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="recordId" value={recordId} />
          <input type="hidden" name="lessonConceptId" value={lessonConceptId} />
          <NativeSelect
            label={m.referenceChoose}
            name="referenceId"
            options={references}
            value={fieldValue(state, "referenceId", "")}
            placeholder="—"
            error={fieldError(state, "referenceId")}
          />
          <FormField
            label={m.referencePages}
            name="pages"
            maxLength={60}
            defaultValue={fieldValue(state, "pages", "")}
            error={fieldError(state, "pages")}
          />
        </>
      )}
    </ActionForm>
  );
}
