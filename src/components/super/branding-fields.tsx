"use client";
import { useEffect, useState } from "react";
import { fieldError, fieldValue } from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { THEMES } from "@/lib/db/schema/tenancy";
import { messages } from "@/lib/messages";
import type { FormState } from "@/modules/organisation/form-state";
import {
  accentIsReadable,
  contrastRatio,
  primaryIsReadable,
  readableTextOn,
} from "@/modules/tenancy/theme";
import { BrandingPreview } from "./branding-preview";
import { PhotoInput } from "./photo-input";

const m = messages.superAdmin.branding;
const HEX = /^#[0-9a-fA-F]{6}$/;

export type BrandingValues = {
  name: string;
  brandName: string;
  shortName: string;
  tagline: string;
  primaryColor: string;
  accentColor: string;
  theme: string;
  welcomeLine: string;
};
const TEXT_FIELDS = [
  ["name", 120],
  ["brandName", 80],
  ["shortName", 40],
  ["tagline", 160],
  ["welcomeLine", 160],
] as const;
/** What the server will say about a colour, while it is being chosen. */
function verdict(key: (typeof COLOR_FIELDS)[number], hex: string) {
  const ok =
    key === "primaryColor" ? primaryIsReadable(hex) : accentIsReadable(hex);
  const against = key === "primaryColor" ? "#ffffff" : readableTextOn(hex);
  return {
    ok,
    text: ok
      ? m.contrast.replace("{ratio}", contrastRatio(hex, against).toFixed(1))
      : key === "primaryColor"
        ? m.tooLight
        : m.unreadable,
  };
}
const COLOR_FIELDS = ["primaryColor", "accentColor"] as const;

/** The branding fields with a preview that follows what is typed or chosen, before anything is saved. */
export function BrandingFields({
  state,
  saved,
  logoUrl,
  photoUrl,
}: {
  state: FormState;
  saved: BrandingValues;
  /** The present logo, or null. */
  logoUrl: string | null;
  /** The present sign-in photo, or null. */
  photoUrl: string | null;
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
  const [photo, setPhoto] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo);
    },
    [photo],
  );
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
        {COLOR_FIELDS.map((key) => {
          const typed = HEX.test(values[key])
            ? verdict(key, values[key])
            : null;
          return (
            <div key={key} className="flex flex-col gap-1">
              <div className="flex items-end gap-3">
                <input
                  type="color"
                  aria-label={`${m.fields[key]}: ${m.pick}`}
                  value={colors[key].toLowerCase()}
                  onChange={(e) => set(key, e.target.value)}
                  className="h-11 w-14 rounded-control border border-line-strong"
                />
                <FormField
                  label={m.fields[key]}
                  hint={m.hints[key]}
                  name={key}
                  maxLength={7}
                  required
                  value={values[key]}
                  onChange={(e) => set(key, e.target.value)}
                  error={fieldError(state, key)}
                />
              </div>
              <p
                aria-live="polite"
                className={`text-sm ${typed && !typed.ok ? "font-medium text-danger" : "text-ink-muted"}`}
              >
                {typed?.text}
              </p>
            </div>
          );
        })}
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">{m.theme}</legend>
          {THEMES.map((theme) => (
            <label key={theme} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="theme"
                value={theme}
                checked={values.theme === theme}
                onChange={() => set("theme", theme)}
              />
              {m.themes[theme]}
            </label>
          ))}
        </fieldset>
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
        <PhotoInput
          name="signInPhoto"
          label={m.fields.signInPhoto}
          hint={m.hints.signInPhoto}
          required={false}
          error={fieldError(state, "signInPhoto")}
          onPicked={(file) => {
            setPhoto(file ? URL.createObjectURL(file) : null);
            if (file) setRemovePhoto(false);
          }}
        />
        {photo ? (
          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              name="photoAgreed"
              value="yes"
              required
              className="mt-1"
            />
            {m.photoAgreed}
          </label>
        ) : null}
        {photoUrl ? (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="removeSignInPhoto"
              value="yes"
              checked={removePhoto}
              onChange={(e) => setRemovePhoto(e.target.checked)}
            />
            {m.removePhoto}
          </label>
        ) : null}
      </div>
      <BrandingPreview
        name={values.name}
        brandName={values.brandName}
        tagline={values.tagline}
        welcomeLine={values.welcomeLine}
        theme={values.theme === "classic" ? "classic" : "modern"}
        colors={colors}
        logoUrl={logo}
        photoUrl={photo ?? (removePhoto ? null : photoUrl)}
      />
    </div>
  );
}
