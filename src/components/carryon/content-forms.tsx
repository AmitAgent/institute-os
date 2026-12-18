"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { Select, TextArea } from "./carryon-forms";

const m = messages.carryon.content;
const langs = messages.carryon.languages;

export type LessonValues = {
  contentType: "long_form" | "short" | "live";
  topic: string;
  classLabel: string | null;
  subject: string | null;
  chapter: string | null;
  language: "en" | "hi";
  notes: string | null;
};

function LessonFields({
  state,
  current,
  withType,
  allowedTypes,
}: {
  state: FormState;
  current: LessonValues;
  withType: boolean;
  allowedTypes: LessonValues["contentType"][];
}) {
  const text = (name: keyof LessonValues, label: string, max: number) => (
    <FormField
      label={label}
      name={name}
      maxLength={max}
      required={name === "topic"}
      defaultValue={fieldValue(state, name, String(current[name] ?? ""))}
      error={fieldError(state, name)}
    />
  );
  return (
    <>
      {withType ? (
        <Select
          label={m.contentType}
          name="contentType"
          defaultValue={fieldValue(state, "contentType", current.contentType)}
          options={allowedTypes.map((t) => ({
            value: t,
            label: m.contentTypes[t],
          }))}
          error={fieldError(state, "contentType")}
        />
      ) : null}
      {text("topic", m.topic, 200)}
      <div className="grid gap-4 sm:grid-cols-3">
        {text("classLabel", m.classLabel, 60)}
        {text("subject", m.subject, 80)}
        {text("chapter", m.chapter, 200)}
      </div>
      <Select
        label={m.language}
        name="language"
        defaultValue={fieldValue(state, "language", current.language)}
        options={[
          { value: "en", label: langs.en },
          { value: "hi", label: langs.hi },
        ]}
        error={fieldError(state, "language")}
      />
      <TextArea
        state={state}
        label={m.notes}
        hint={m.notesHint}
        name="notes"
        saved={current.notes ?? ""}
        maxLength={2000}
      />
    </>
  );
}

export function NewProjectForm({
  action,
  allowedTypes,
  defaultLanguage,
  prefill,
}: {
  action: FormAction;
  allowedTypes: LessonValues["contentType"][];
  defaultLanguage: "en" | "hi";
  /** Phase 52: what the assistant filled in from Sir's words; checked again by the server on save. */
  prefill?: {
    type: string;
    topic: string;
    classLabel: string;
    subject: string;
    when: string;
  };
}) {
  const type = allowedTypes.find((t) => t === prefill?.type);
  return (
    <ActionForm
      action={action}
      submitLabel={m.create}
      pendingLabel={m.creating}
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state) => (
        <>
          {prefill?.when ? (
            <input type="hidden" name="when" value={prefill.when} />
          ) : null}
          <LessonFields
            state={state}
            withType
            allowedTypes={allowedTypes}
            current={{
              contentType: type ?? allowedTypes[0] ?? "long_form",
              topic: prefill?.topic ?? "",
              classLabel: prefill?.classLabel || null,
              subject: prefill?.subject || null,
              chapter: null,
              language: defaultLanguage,
              notes: null,
            }}
          />
        </>
      )}
    </ActionForm>
  );
}

export function LessonForm({
  action,
  projectId,
  current,
}: {
  action: FormAction;
  projectId: string;
  current: LessonValues;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveDetails}
      pendingLabel={m.savingDetails}
      variant="secondary"
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <LessonFields
            state={state}
            current={current}
            withType={false}
            allowedTypes={[]}
          />
        </>
      )}
    </ActionForm>
  );
}

export type MetadataValues = {
  title: string;
  description: string;
  tags: string[];
  hashtags: string[];
  playlistSuggestions: string[];
};

export function MetadataForm({
  action,
  projectId,
  baseVersion,
  current,
}: {
  action: FormAction;
  projectId: string;
  baseVersion: number;
  current: MetadataValues;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveEdit}
      pendingLabel={m.savingEdit}
      className="flex max-w-3xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="baseVersion" value={baseVersion} />
          <FormField
            label={m.fieldTitle}
            hint={m.titleHint}
            name="title"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "title", current.title)}
            error={fieldError(state, "title")}
          />
          <TextArea
            state={state}
            label={m.fieldDescription}
            hint={m.descriptionHint}
            name="description"
            saved={current.description}
            maxLength={5000}
            rows={12}
          />
          <TextArea
            state={state}
            label={m.tags}
            hint={m.tagsHint}
            name="tags"
            saved={current.tags.join("\n")}
            maxLength={2000}
            rows={4}
          />
          <TextArea
            state={state}
            label={m.hashtags}
            hint={messages.carryon.defaultHashtagsHint}
            name="hashtags"
            saved={current.hashtags.join(" ")}
            maxLength={1000}
            rows={2}
          />
          <TextArea
            state={state}
            label={m.playlists}
            hint={m.playlistsHint}
            name="playlistSuggestions"
            saved={current.playlistSuggestions.join("\n")}
            maxLength={800}
            rows={3}
          />
        </>
      )}
    </ActionForm>
  );
}

/** A one-button form with hidden values (generate, submit, approve, reopen). */
export function ButtonForm({
  action,
  label,
  pendingLabel,
  hidden,
  variant = "primary",
}: {
  action: FormAction;
  label: string;
  pendingLabel: string;
  hidden: Record<string, string | number>;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={pendingLabel}
      variant={variant}
      className="flex max-w-xl flex-col gap-2"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </ActionForm>
  );
}

export function AttachVideoForm({
  action,
  projectId,
}: {
  action: FormAction;
  projectId: string;
}) {
  const u = messages.carryon.upload;
  return (
    <ActionForm
      action={action}
      submitLabel={u.attach}
      pendingLabel={u.attaching}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <FormField
            label={u.attachField}
            name="video"
            required
            maxLength={300}
            defaultValue={fieldValue(state, "video", "")}
            error={fieldError(state, "video")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function BriefForm({
  action,
  projectId,
  current,
}: {
  action: FormAction;
  projectId: string;
  current: string | null;
}) {
  const t = messages.carryon.thumbnails;
  return (
    <ActionForm
      action={action}
      submitLabel={t.saveBrief}
      pendingLabel={t.savingBrief}
      variant="secondary"
      className="flex max-w-2xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <TextArea
            state={state}
            label={t.brief}
            name="brief"
            saved={current ?? ""}
            maxLength={2000}
            rows={6}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ThumbnailUploadForm({
  action,
  projectId,
}: {
  action: FormAction;
  projectId: string;
}) {
  const t = messages.carryon.thumbnails;
  return (
    <ActionForm
      action={action}
      submitLabel={t.upload}
      pendingLabel={t.uploading}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <p className="text-sm text-slate-700">{t.uploadHint}</p>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium text-slate-900">{t.file}</span>
            <input
              type="file"
              name="file"
              required
              accept="image/png,image/jpeg"
              className="min-h-11"
            />
          </label>
          <Select
            label={t.made}
            name="provider"
            defaultValue={fieldValue(state, "provider", "manual")}
            options={[
              { value: "manual", label: t.provider.manual },
              { value: "template", label: t.provider.template },
            ]}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ApproveThumbnailForm({
  action,
  projectId,
  thumbnailId,
}: {
  action: FormAction;
  projectId: string;
  thumbnailId: string;
}) {
  const t = messages.carryon.thumbnails;
  return (
    <ActionForm
      action={action}
      submitLabel={t.approve}
      pendingLabel={t.approving}
      className="flex max-w-xl flex-col gap-2"
    >
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="thumbnailId" value={thumbnailId} />
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-medium text-slate-900">
          {t.checklistHeading}
        </legend>
        {Object.entries(t.checklist).map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="checklist"
              value={key}
              className="h-5 w-5"
            />
            {label}
          </label>
        ))}
      </fieldset>
    </ActionForm>
  );
}

/** Confirmation box every YouTube-changing live form carries (Phase 34). */
function Confirm({ label }: { label: string }) {
  return (
    <label className="flex min-h-11 items-start gap-2">
      <input
        type="checkbox"
        name="confirm"
        value="yes"
        required
        className="mt-1 h-5 w-5"
      />
      <span>{label}</span>
    </label>
  );
}

export function ScheduleLiveForm({
  action,
  projectId,
  streams,
  zone,
  defaultWhen,
}: {
  action: FormAction;
  projectId: string;
  streams: { id: string; title: string }[];
  zone: string;
  defaultWhen: string;
}) {
  const l = messages.carryon.liveClasses;
  return (
    <ActionForm
      action={action}
      submitLabel={l.schedule}
      pendingLabel={l.scheduling}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <FormField
            label={l.when.replace("{zone}", zone)}
            name="when"
            type="datetime-local"
            required
            defaultValue={fieldValue(state, "when", defaultWhen)}
            error={fieldError(state, "when")}
          />
          <Select
            label={l.stream}
            name="streamId"
            defaultValue={fieldValue(state, "streamId", streams[0]?.id ?? "")}
            options={streams.map((s) => ({ value: s.id, label: s.title }))}
          />
          <p className="text-sm text-slate-700">{l.streamHint}</p>
          <Confirm label={l.confirm} />
        </>
      )}
    </ActionForm>
  );
}

export function RescheduleLiveForm({
  action,
  projectId,
  broadcastId,
  zone,
  current,
}: {
  action: FormAction;
  projectId: string;
  broadcastId: string;
  zone: string;
  current: string;
}) {
  const l = messages.carryon.liveClasses;
  return (
    <ActionForm
      action={action}
      submitLabel={l.reschedule}
      pendingLabel={l.rescheduling}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="broadcastId" value={broadcastId} />
          <FormField
            label={l.when.replace("{zone}", zone)}
            name="when"
            type="datetime-local"
            required
            defaultValue={fieldValue(state, "when", current)}
          />
          <Confirm label={l.rescheduleConfirm} />
        </>
      )}
    </ActionForm>
  );
}

export function RebindLiveForm({
  action,
  projectId,
  broadcastId,
  streams,
  current,
}: {
  action: FormAction;
  projectId: string;
  broadcastId: string;
  streams: { id: string; title: string }[];
  current: string;
}) {
  const l = messages.carryon.liveClasses;
  return (
    <ActionForm
      action={action}
      submitLabel={l.rebind}
      pendingLabel={l.rebinding}
      variant="secondary"
      className="flex max-w-xl flex-col gap-3"
    >
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="broadcastId" value={broadcastId} />
      <Select
        label={l.stream}
        name="streamId"
        defaultValue={current}
        options={streams.map((s) => ({ value: s.id, label: s.title }))}
      />
    </ActionForm>
  );
}

export function CancelLiveForm({
  action,
  projectId,
  broadcastId,
}: {
  action: FormAction;
  projectId: string;
  broadcastId: string;
}) {
  const l = messages.carryon.liveClasses;
  return (
    <ActionForm
      action={action}
      submitLabel={l.cancel}
      pendingLabel={l.cancelling}
      variant="danger"
      className="flex max-w-xl flex-col gap-3"
    >
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="broadcastId" value={broadcastId} />
      <Confirm label={l.cancelConfirm} />
    </ActionForm>
  );
}

const chatModes = (
  ["ignore", "draft_only", "human_approval", "auto_reply"] as const
).map((value) => ({ value, label: messages.carryon.chat.modes[value] }));

export function StartChatForm({
  action,
  projectId,
  broadcastId,
  suggestion,
}: {
  action: FormAction;
  projectId: string;
  broadcastId: string;
  suggestion: string;
}) {
  const c = messages.carryon.chat;
  return (
    <ActionForm
      action={action}
      submitLabel={c.start}
      pendingLabel={c.starting}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="broadcastId" value={broadcastId} />
          <Select
            label={c.mode}
            name="mode"
            defaultValue={fieldValue(state, "mode", "human_approval")}
            options={chatModes}
          />
          <TextArea
            state={state}
            label={c.lessonContext}
            hint={c.lessonContextHint}
            name="lessonContext"
            saved={suggestion}
            rows={6}
            maxLength={4000}
          />
          <FormField
            label={c.maxDrafts}
            name="maxDrafts"
            type="number"
            inputMode="numeric"
            min={1}
            max={200}
            defaultValue={fieldValue(state, "maxDrafts", "40")}
            error={fieldError(state, "maxDrafts")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ChatModeForm({
  action,
  sessionId,
  current,
}: {
  action: FormAction;
  sessionId: string;
  current: string;
}) {
  const c = messages.carryon.chat;
  return (
    <ActionForm
      action={action}
      submitLabel={c.changeMode}
      pendingLabel={c.changingMode}
      variant="secondary"
      className="flex max-w-xl flex-col gap-2"
    >
      <input type="hidden" name="sessionId" value={sessionId} />
      <Select
        label={c.mode}
        name="mode"
        defaultValue={current}
        options={chatModes}
      />
    </ActionForm>
  );
}

export function ApproveReplyForm({
  action,
  sessionId,
  draftId,
  text,
}: {
  action: FormAction;
  sessionId: string;
  draftId: string;
  text: string;
}) {
  const c = messages.carryon.chat;
  return (
    <ActionForm
      action={action}
      submitLabel={c.approve}
      pendingLabel={c.approving}
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="sessionId" value={sessionId} />
          <input type="hidden" name="draftId" value={draftId} />
          <TextArea
            state={state}
            label={c.edit}
            name="text"
            saved={text}
            rows={3}
            maxLength={200}
          />
        </>
      )}
    </ActionForm>
  );
}

/** The teacher's own reply to a message that waited for them (ADR-0046). */
export function TeacherReplyForm({
  action,
  sessionId,
  messageId,
}: {
  action: FormAction;
  sessionId: string;
  messageId: string;
}) {
  const c = messages.carryon.chat;
  return (
    <ActionForm
      action={action}
      submitLabel={c.sendReply}
      pendingLabel={c.sendingReply}
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="sessionId" value={sessionId} />
          <input type="hidden" name="messageId" value={messageId} />
          <TextArea
            state={state}
            label={c.teacherReply}
            name="text"
            saved=""
            rows={2}
            maxLength={200}
          />
        </>
      )}
    </ActionForm>
  );
}

export function TranscriptUploadForm({
  action,
  projectId,
}: {
  action: FormAction;
  projectId: string;
}) {
  const l = messages.carryon.learning;
  return (
    <ActionForm
      action={action}
      submitLabel={l.upload}
      pendingLabel={l.uploading}
      variant="secondary"
      className="flex max-w-xl flex-col gap-2"
    >
      <input type="hidden" name="projectId" value={projectId} />
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-slate-900">
          {l.uploadLabel}
        </span>
        <input
          type="file"
          name="file"
          required
          accept=".vtt,.srt,text/vtt,application/x-subrip,text/plain"
          className="min-h-11"
        />
      </label>
    </ActionForm>
  );
}

export function LibraryLinkForm({
  action,
  draftId,
  projectId,
  groups,
}: {
  action: FormAction;
  draftId: string;
  projectId: string;
  groups: { key: string; label: string }[];
}) {
  const l = messages.carryon.learning;
  return (
    <ActionForm
      action={action}
      submitLabel={l.send}
      pendingLabel={l.sending}
      variant="secondary"
      className="flex max-w-xl flex-col gap-2"
    >
      <input type="hidden" name="draftId" value={draftId} />
      <input type="hidden" name="projectId" value={projectId} />
      <p className="text-sm text-slate-700">{l.libraryHint}</p>
      <Select
        label={l.group}
        name="groupKey"
        defaultValue={groups[0]?.key ?? ""}
        options={groups.map((g) => ({ value: g.key, label: g.label }))}
      />
    </ActionForm>
  );
}

export function AddShortForm({
  action,
  projectId,
}: {
  action: FormAction;
  projectId: string;
}) {
  const s = messages.carryon.shortClips;
  return (
    <ActionForm
      action={action}
      submitLabel={s.add}
      pendingLabel={s.adding}
      variant="secondary"
      className="flex max-w-xl flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="projectId" value={projectId} />
          <p className="text-sm text-slate-700">{s.addHint}</p>
          <div className="grid grid-cols-2 gap-2">
            <FormField
              label={s.fromLine}
              name="start"
              type="number"
              inputMode="numeric"
              min={0}
              required
              defaultValue={fieldValue(state, "start", "")}
            />
            <FormField
              label={s.toLine}
              name="end"
              type="number"
              inputMode="numeric"
              min={0}
              required
              defaultValue={fieldValue(state, "end", "")}
            />
          </div>
          <FormField
            label={s.title}
            name="title"
            required
            maxLength={100}
            defaultValue={fieldValue(state, "title", "")}
          />
        </>
      )}
    </ActionForm>
  );
}

export type AutopilotFormValues = {
  weekday: number;
  publishTime: string;
  format: string;
  language: string;
  topicCategories: string[];
  audience: string;
  visibility: string;
  runBudget: string;
  monthBudget: string;
  productionCap: string;
  pauseFrom: string;
  pauseUntil: string;
};

export function AutopilotSettingsForm({
  action,
  values,
  zone,
  categories,
}: {
  action: FormAction;
  values: AutopilotFormValues;
  zone: string;
  categories: readonly string[];
}) {
  const a = messages.carryon.autopilot;
  return (
    <ActionForm
      action={action}
      submitLabel={a.save}
      pendingLabel={a.saving}
      className="flex max-w-xl flex-col gap-3"
    >
      {(state) => (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select
              label={a.weekday}
              name="weekday"
              defaultValue={fieldValue(
                state,
                "weekday",
                String(values.weekday),
              )}
              options={[1, 2, 3, 4, 5, 6, 7].map((d) => ({
                value: String(d),
                label: a.weekdays[d]!,
              }))}
              error={fieldError(state, "weekday")}
            />
            <FormField
              label={a.time.replace("{zone}", zone)}
              name="publishTime"
              type="time"
              required
              defaultValue={fieldValue(
                state,
                "publishTime",
                values.publishTime,
              )}
              error={fieldError(state, "publishTime")}
            />
            <Select
              label={a.format}
              name="format"
              defaultValue={fieldValue(state, "format", values.format)}
              options={Object.entries(a.formats).map(([value, label]) => ({
                value,
                label,
              }))}
            />
            <Select
              label={a.language}
              name="language"
              defaultValue={fieldValue(state, "language", values.language)}
              options={Object.entries(langs).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-sm font-medium text-slate-900">
              {a.categories}
            </legend>
            {categories.map((c) => (
              <label key={c} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  name="topicCategories"
                  value={c}
                  defaultChecked={values.topicCategories.includes(c)}
                  className="h-5 w-5"
                />
                <span>{a.categoryNames[c] ?? c}</span>
              </label>
            ))}
            {fieldError(state, "topicCategories") ? (
              <span className="text-sm text-red-800">
                {fieldError(state, "topicCategories")}
              </span>
            ) : null}
          </fieldset>
          <FormField
            label={a.audience}
            name="audience"
            maxLength={300}
            defaultValue={fieldValue(state, "audience", values.audience)}
            error={fieldError(state, "audience")}
          />
          <p className="text-sm text-slate-700">{a.audienceHint}</p>
          <Select
            label={a.visibility}
            name="visibility"
            defaultValue={fieldValue(state, "visibility", values.visibility)}
            options={Object.entries(a.visibilities).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              label={a.runBudget}
              name="runBudgetUsd"
              inputMode="decimal"
              required
              defaultValue={fieldValue(state, "runBudgetUsd", values.runBudget)}
              error={fieldError(state, "runBudgetUsd")}
            />
            <FormField
              label={a.monthBudget}
              name="monthBudgetUsd"
              inputMode="decimal"
              required
              defaultValue={fieldValue(
                state,
                "monthBudgetUsd",
                values.monthBudget,
              )}
              error={fieldError(state, "monthBudgetUsd")}
            />
          </div>
          <p className="text-sm text-slate-700">{a.budgetHint}</p>
          <FormField
            label={a.productionCap}
            name="productionCapUsd"
            inputMode="decimal"
            required
            defaultValue={fieldValue(
              state,
              "productionCapUsd",
              values.productionCap,
            )}
            error={fieldError(state, "productionCapUsd")}
          />
          <p className="text-sm text-slate-700">{a.productionHint}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              label={a.pauseFrom}
              name="pauseFrom"
              type="date"
              defaultValue={fieldValue(state, "pauseFrom", values.pauseFrom)}
              error={fieldError(state, "pauseFrom")}
            />
            <FormField
              label={a.pauseUntil}
              name="pauseUntil"
              type="date"
              defaultValue={fieldValue(state, "pauseUntil", values.pauseUntil)}
              error={fieldError(state, "pauseUntil")}
            />
          </div>
          <p className="text-sm text-slate-700">{a.pauseHint}</p>
          <p className="text-sm font-medium">{a.approvalNote}</p>
        </>
      )}
    </ActionForm>
  );
}

export function EnableAutopilotForm({ action }: { action: FormAction }) {
  const a = messages.carryon.autopilot;
  return (
    <ActionForm
      action={action}
      submitLabel={a.enable}
      pendingLabel={a.enabling}
      className="flex max-w-xl flex-col gap-3"
    >
      {() => <Confirm label={a.confirmEnable} />}
    </ActionForm>
  );
}
