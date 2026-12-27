import { z } from "zod";
import {
  SUPPORTED_LANGUAGES,
  TENANT_STATUSES,
  THEMES,
  WEBSITE_TEMPLATES,
} from "@/lib/db/schema";
import type { TenantConfig, TenantRecord } from "./types";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
// Site-relative only: a leading "//" would be a protocol-relative URL to another host.
const localAssetPath = z
  .string()
  .regex(/^\/[A-Za-z0-9._-][A-Za-z0-9._/-]*$/)
  .refine((path) => !path.includes(".."));
const optionalText = z
  .string()
  .nullable()
  .transform((v) => (v === null || v.trim() === "" ? null : v.trim()));

const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "unknown time zone");

const recordSchema = z.object({
  tenant: z.object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().trim().min(1),
    status: z.enum(TENANT_STATUSES),
    primaryDomain: z.string().nullable(),
    archivedAt: z.date().nullable(),
  }),
  settings: z.object({
    defaultLanguage: z.enum(SUPPORTED_LANGUAGES),
    timezone,
    currencyCode: z.string().regex(/^[A-Z]{3}$/),
    contactPhone: optionalText,
    contactEmail: optionalText,
    addressLine: optionalText,
    city: optionalText,
    state: optionalText,
    postalCode: optionalText,
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    publicContactApproved: z.boolean(),
  }),
  branding: z.object({
    brandName: optionalText,
    shortName: optionalText,
    tagline: optionalText,
    logoPath: localAssetPath.nullable(),
    primaryColor: hexColor,
    accentColor: hexColor,
    websiteTemplate: z.enum(WEBSITE_TEMPLATES).default("school"),
    theme: z.enum(THEMES).default("modern"),
    welcomeLine: optionalText.default(null),
    signInPhotoPath: localAssetPath.nullable().default(null),
  }),
});

export type ParsedTenant =
  { kind: "ok"; config: TenantConfig; archived: boolean } | { kind: "invalid" };

/**
 * Validates a repository record again in application code. The database already has CHECK
 * constraints; this guards the UI (colours become CSS, paths become <img src>) against anything
 * that slipped in through a future write path.
 */
export function parseTenantRecord(record: TenantRecord): ParsedTenant {
  const parsed = recordSchema.safeParse(record);
  if (!parsed.success) return { kind: "invalid" };
  const { tenant, settings, branding } = parsed.data;
  return {
    kind: "ok",
    archived: tenant.archivedAt !== null,
    config: {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      status: tenant.status,
      domain: tenant.primaryDomain,
      settings,
      branding,
    },
  };
}
