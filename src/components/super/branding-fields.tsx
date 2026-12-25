"use client";
import { useEffect, useState } from "react";
import { fieldError, fieldValue } from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import { brandCssVars } from "@/modules/tenancy/theme";

const m = messages.superAdmin.branding;
const HEX = /^#[0-9a-fA-F]{6}$/;

export type BrandingValues = {
  name: string;
  brandName: string;
  shortName: string;
  tagline: string;
  primaryColor: string;
  accentColor: string;
};
const TEXT_FIELDS = [
  ["name", 120],
  ["brandName", 80],
  ["shortName", 40],
  ["tagline", 160],
] as const;
const COLOR_FIELDS = ["primaryColor", "accentColor"] as const;

/** The branding fields with a preview that follows what is typed or chosen, before anything is saved. */
export function BrandingFields({
  state,
  saved,
  logoUrl,
}: {
  state: FormState;
  saved: BrandingValues;
  /** The present logo, or null. */
  logoUrl: string | null;
}) {
  const [values, setValues] = useState<BrandingValues>(() => ({
    ...saved,
    ...(Object.fromEntries(
      Object.keys(saved).map((k) => [
        k,
        fieldValue(state, k, saved[k as keyof BrandingValues]),
      ]),
    ) as BrandingValues),
  }));
  const [picked, setPicked] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  useEffect(
    () => () => {
      if (picked) URL.revokeObjectURL(picked);
    },
    [picked],
  );
  const set = (key: keyof BrandingValues, value: string) =>
    setValues((v) => ({ ...v, [key]: value }));
  const logo = picked ?? (remove ? null : logoUrl);
  const colors = {
    primaryColor: HEX.test(values.primaryColor)
      ? values.primaryColor
      : saved.primaryColor,
    accentColor: HEX.test(values.accentColor)
      ? values.accentColor
      : saved.accentColor,
  };
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        {TEXT_FIELDS.map(([key, max]) => (
          <FormField
            key={key}
            label={m.fields[key]}
            hint={m.hints[key]}
            name={key}
            maxLength={max}
            required={key === "name"}
            value={values[key]}
            onChange={(e) => set(key, e.target.value)}
            error={fieldError(state, key)}
          />
        ))}
        {COLOR_FIELDS.map((key) => (
          <div key={key} className="flex items-end gap-3">
            <input
              type="color"
              aria-label={`${m.fields[key]}: ${m.pick}`}
              value={colors[key].toLowerCase()}
              onChange={(e) => set(key, e.target.value)}
              className="h-11 w-14 rounded border border-slate-500"
            />
            <FormField
              label={m.fields[key]}
              name={key}
              maxLength={7}
              required
              value={values[key]}
              onChange={(e) => set(key, e.target.value)}
              error={fieldError(state, key)}
            />
          </div>
        ))}
        <FormField
          label={m.fields.logo}
          hint={m.hints.logo}
          name="logo"
          type="file"
          accept="image/png,image/jpeg"
          error={fieldError(state, "logo")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            setPicked(file ? URL.createObjectURL(file) : null);
            if (file) setRemove(false);
          }}
        />
        {logoUrl ? (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="removeLogo"
              value="yes"
              checked={remove}
              onChange={(e) => setRemove(e.target.checked)}
            />
            {m.removeLogo}
          </label>
        ) : null}
      </div>
      <section aria-label={m.preview} className="flex flex-col gap-2">
        <h3 className="font-semibold">{m.preview}</h3>
        <div
          style={brandCssVars(colors)}
          className="overflow-hidden rounded-lg border border-slate-300"
        >
          <div className="flex items-center gap-3 border-b-4 border-[var(--brand-accent)] bg-[var(--brand-primary)] px-4 py-3 text-[var(--brand-on-primary)]">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a local file not uploaded yet, or a guarded route
              <img
                src={logo}
                alt=""
                className="h-12 w-12 shrink-0 object-contain"
              />
            ) : null}
            <span className="flex flex-col leading-tight">
              {values.brandName ? (
                <span className="text-sm font-medium">{values.brandName}</span>
              ) : null}
              <span className="font-semibold">{values.name}</span>
            </span>
          </div>
          <div className="flex flex-col items-start gap-3 bg-white p-4">
            <p className="text-2xl font-bold text-slate-950">{values.name}</p>
            {values.tagline ? (
              <p className="text-slate-700">{values.tagline}</p>
            ) : null}
            <span className="inline-flex min-h-11 items-center rounded-md bg-[var(--brand-primary)] px-5 font-semibold text-[var(--brand-on-primary)]">
              {messages.public.admissionsCta}
            </span>
          </div>
        </div>
        <p className="text-sm text-slate-700">{m.previewNote}</p>
      </section>
    </div>
  );
}
