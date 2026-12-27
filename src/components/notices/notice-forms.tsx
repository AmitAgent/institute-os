"use client";
import { useId } from "react";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";

const m = messages.notices;

type Choice = { value: string; label: string };

export type NoticeFormOptions = {
  wide: boolean;
  branches: Choice[];
  programs: Choice[];
  classes: Choice[];
  sections: Choice[];
  batches: Choice[];
  guardians: Choice[];
};

export type NoticeFormValues = {
  title: string;
  body: string;
  expiresAt: string;
  institute: boolean;
  /** Chosen ids per audience kind. */
  chosen: Record<string, string[]>;
};

const EMPTY: NoticeFormValues = {
  title: "",
  body: "",
  expiresAt: "",
  institute: false,
  chosen: {},
};

function MultiSelect({
  label,
  name,
  options,
  chosen,
}: {
  label: string;
  name: string;
  options: Choice[];
  chosen: string[];
}) {
  const id = useId();
  if (options.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <select
        id={id}
        name={name}
        multiple
        defaultValue={chosen}
        size={Math.min(6, Math.max(3, options.length))}
        className="w-full rounded-control border border-line-strong bg-surface px-2 py-1 text-base text-ink"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Create a draft, or (with `noticeId`) edit one: title, body, optional end and audiences. */
export function NoticeForm({
  action,
  options,
  noticeId,
  current = EMPTY,
}: {
  action: FormAction;
  options: NoticeFormOptions;
  noticeId?: string;
  current?: NoticeFormValues;
}) {
  const editing = Boolean(noticeId);
  return (
    <ActionForm
      action={action}
      submitLabel={editing ? m.save : m.create}
      pendingLabel={editing ? m.saving : m.creating}
      className="flex max-w-2xl flex-col gap-4"
    >
      {(state: FormState) => (
        <>
          {noticeId ? (
            <input type="hidden" name="noticeId" value={noticeId} />
          ) : null}
          <FormField
            label={m.noticeTitle}
            name="title"
            required
            maxLength={150}
            autoComplete="off"
            defaultValue={fieldValue(state, "title", current.title)}
            error={fieldError(state, "title")}
          />
          <div className="flex flex-col gap-1">
            <label
              htmlFor="notice-body"
              className="text-sm font-medium text-ink"
            >
              {m.body}
            </label>
            <p className="text-sm text-ink-muted">{m.bodyHint}</p>
            <textarea
              id="notice-body"
              name="body"
              required
              maxLength={5000}
              rows={6}
              defaultValue={fieldValue(state, "body", current.body)}
              className="rounded-control border border-line-strong bg-surface px-3 py-2 text-base text-ink"
            />
            {fieldError(state, "body") ? (
              <p className="text-sm font-medium text-danger">
                {fieldError(state, "body")}
              </p>
            ) : null}
          </div>
          <FormField
            label={m.expiresAt}
            hint={m.expiresHint}
            name="expiresAt"
            type="datetime-local"
            defaultValue={fieldValue(state, "expiresAt", current.expiresAt)}
            error={fieldError(state, "expiresAt")}
          />
          <fieldset className="flex flex-col gap-3 rounded-control border border-line p-3 bg-surface">
            <legend className="px-1 font-medium">{m.audienceHeading}</legend>
            <p className="text-sm text-ink-muted">{m.audienceHint}</p>
            {fieldError(state, "audiences") ? (
              <p className="text-sm font-medium text-danger">
                {fieldError(state, "audiences")}
              </p>
            ) : null}
            {options.wide ? (
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  name="institute"
                  defaultChecked={current.institute}
                  className="h-5 w-5"
                />
                {m.institute}
              </label>
            ) : null}
            <MultiSelect
              label={m.branches}
              name="branch"
              options={options.branches}
              chosen={current.chosen.branch ?? []}
            />
            <MultiSelect
              label={m.programs}
              name="program"
              options={options.programs}
              chosen={current.chosen.program ?? []}
            />
            <MultiSelect
              label={m.classes}
              name="class"
              options={options.classes}
              chosen={current.chosen.class ?? []}
            />
            <MultiSelect
              label={m.sections}
              name="section"
              options={options.sections}
              chosen={current.chosen.section ?? []}
            />
            <MultiSelect
              label={m.batches}
              name="batch"
              options={options.batches}
              chosen={current.chosen.batch ?? []}
            />
            <MultiSelect
              label={m.guardians}
              name="guardian"
              options={options.guardians}
              chosen={current.chosen.guardian ?? []}
            />
          </fieldset>
        </>
      )}
    </ActionForm>
  );
}

export function PublishForm({
  action,
  noticeId,
}: {
  action: FormAction;
  noticeId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.publish}
      pendingLabel={m.publishing}
      className="flex max-w-xl flex-col gap-4"
    >
      {(state) => (
        <>
          <input type="hidden" name="noticeId" value={noticeId} />
          <FormField
            label={m.publishAt}
            hint={m.publishHint}
            name="publishAt"
            type="datetime-local"
            defaultValue={fieldValue(state, "publishAt", "")}
            error={fieldError(state, "publishAt")}
          />
        </>
      )}
    </ActionForm>
  );
}

export function ExpireForm({
  action,
  noticeId,
}: {
  action: FormAction;
  noticeId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.expire}
      pendingLabel={m.expiring}
      variant="danger"
      className="flex max-w-xl flex-col gap-4"
    >
      <input type="hidden" name="noticeId" value={noticeId} />
    </ActionForm>
  );
}
