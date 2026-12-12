import { z } from "zod";
import {
  CARRYON_LANGUAGES,
  CARRYON_VISIBILITIES,
} from "@/lib/db/schema/carryon";

/** Optional text: blank becomes null, otherwise trimmed and limited. */
const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

const httpsUrl = z
  .string()
  .trim()
  .max(500, "Keep links under 500 characters.")
  .refine((v) => {
    try {
      const url = new URL(v);
      return url.protocol === "https:" || url.protocol === "http:";
    } catch {
      return false;
    }
  }, "Enter a full link starting with https://");

export const workspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a name.")
    .max(120, "Keep the name under 120 characters."),
});
export type WorkspaceInput = z.input<typeof workspaceSchema>;

export const channelSettingsSchema = z
  .object({
    shortsEnabled: z.boolean(),
    longFormEnabled: z.boolean(),
    liveEnabled: z.boolean(),
    defaultVisibility: z.enum(CARRYON_VISIBILITIES, {
      message: "Choose private or unlisted.",
    }),
    topics: optionalText(2000, "Keep topics under 2000 characters."),
  })
  .refine((v) => v.shortsEnabled || v.longFormEnabled || v.liveEnabled, {
    message: "Turn on at least one content type.",
    path: ["shortsEnabled"],
  });
export type ChannelSettingsInput = z.input<typeof channelSettingsSchema>;

/** One link or hashtag per line (or comma separated). */
export const splitList = (value: string | undefined | null): string[] =>
  (value ?? "")
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter((v) => v.length > 0);

export const brandingSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Enter the name shown on videos.")
    .max(120, "Keep the name under 120 characters."),
  teacherName: optionalText(120, "Keep this under 120 characters."),
  address: optionalText(500, "Keep the address under 500 characters."),
  contactPhone: z
    .string()
    .trim()
    .max(40, "Keep the phone under 40 characters.")
    .refine(
      (v) =>
        v === "" ||
        (v.replace(/\D/g, "").length >= 10 && /^[+\d\s()-]+$/.test(v)),
      "Enter a phone number with at least 10 digits.",
    )
    .transform((v) => (v === "" ? null : v))
    .optional()
    .transform((v) => v ?? null),
  contactEmail: z
    .string()
    .trim()
    .max(254, "Keep the email under 254 characters.")
    .refine(
      (v) => v === "" || z.email().safeParse(v).success,
      "Enter a valid email.",
    )
    .transform((v) => (v === "" ? null : v))
    .optional()
    .transform((v) => v ?? null),
  websiteUrl: z
    .union([z.literal(""), httpsUrl])
    .optional()
    .transform((v) => (v ? v : null)),
  socialLinks: z.array(httpsUrl).max(10, "Add at most 10 links.").default([]),
  standardDescription: optionalText(3000, "Keep this under 3000 characters."),
  disclaimer: optionalText(1000, "Keep the disclaimer under 1000 characters."),
  defaultLanguage: z.enum(CARRYON_LANGUAGES, { message: "Choose a language." }),
  defaultHashtags: z
    .array(
      z
        .string()
        .trim()
        .transform((v) => (v.startsWith("#") ? v : `#${v}`))
        .refine(
          (v) => /^#[\p{L}\p{N}_]{1,50}$/u.test(v),
          "Hashtags are one word each: letters, numbers or _.",
        ),
    )
    .max(15, "Add at most 15 hashtags.")
    .default([]),
  playlistPreferences: optionalText(1000, "Keep this under 1000 characters."),
});
export type BrandingInput = z.input<typeof brandingSchema>;

/** USD with up to 2 decimals, as typed by a person. 0 means no AI at all. */
export const budgetSchema = z.object({
  monthlyLimitUsd: z
    .string()
    .trim()
    .regex(
      /^\d{1,4}(\.\d{1,2})?$/,
      "Enter an amount in US dollars, like 5 or 12.50.",
    )
    .transform((v) => Math.round(Number(v) * 100) * 10_000)
    .refine(
      (v) => v <= 1_000_000_000,
      "The limit can be at most 1000 US dollars a month.",
    ),
});
export type BudgetInput = z.input<typeof budgetSchema>;

/** Micro US dollars as "$1.23" (rounded up to the cent, so spend is never shown lower than it is). */
export function formatMicroUsd(micro: number): string {
  const cents = Math.ceil(micro / 10_000);
  return `$${(cents / 100).toFixed(2)}`;
}

/** A stored time as "11 Dec 2026, 9:00 am" in the institute's time zone. */
export function formatWhen(value: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(value);
}
