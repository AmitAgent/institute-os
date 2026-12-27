import { messages } from "@/lib/messages";
import {
  GUARDIAN_ACCESS_AREAS,
  GUARDIAN_RELATIONSHIPS,
  VERIFICATION_METHODS,
  type GuardianAccessArea,
  type GuardianRelationship,
  type VerificationMethod,
} from "@/lib/db/schema/students";

const m = messages.students;

export const RELATIONSHIP_LABELS: Record<GuardianRelationship, string> = {
  mother: m.relMother,
  father: m.relFather,
  grandparent: m.relGrandparent,
  other_relative: m.relOtherRelative,
  legal_guardian: m.relLegalGuardian,
};

export const METHOD_LABELS: Record<VerificationMethod, string> = {
  in_person: m.methodInPerson,
  document_checked: m.methodDocument,
  other: m.methodOther,
};

export const AREA_LABELS: Record<GuardianAccessArea, string> = {
  attendance: m.areaAttendance,
  fees: m.areaFees,
  results: m.areaResults,
  homework: m.areaHomework,
  notices: m.areaNotices,
};

/** A date in the institute's own time zone. A bad zone falls back to UTC rather than failing the page. */
export function formatDate(date: Date, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = { dateStyle: "medium" };
  try {
    return new Intl.DateTimeFormat("en-IN", { ...options, timeZone }).format(
      date,
    );
  } catch {
    return new Intl.DateTimeFormat("en-IN", {
      ...options,
      timeZone: "UTC",
    }).format(date);
  }
}

/** A `YYYY-MM-DD` date of birth shown as a plain date. It has no time or zone, so it is never shifted. */
export function formatDateOfBirth(value: string | null): string {
  if (!value) return m.dobNotGiven;
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year!, month! - 1, day!)));
}

/** The page number from a query string: a whole number from 1 up, otherwise 1. */
export function parsePage(value: string | undefined): number {
  if (!value || !/^[0-9]{1,5}$/.test(value)) return 1;
  const page = Number(value);
  return page >= 1 ? page : 1;
}

/** Choices for the link forms. Built on the server and passed down, so browser code imports no database code. */
export const relationshipOptions = GUARDIAN_RELATIONSHIPS.map((value) => ({
  value,
  label: RELATIONSHIP_LABELS[value],
}));
export const areaOptions = GUARDIAN_ACCESS_AREAS.map((value) => ({
  value,
  label: AREA_LABELS[value],
}));
export const methodOptions = VERIFICATION_METHODS.map((value) => ({
  value,
  label: METHOD_LABELS[value],
}));
export const linkOptions = {
  relationships: relationshipOptions,
  areas: areaOptions,
};

/** A new link: nothing chosen yet, no messaging consent, and the usual areas ticked (staff can untick). */
export const NEW_LINK_DEFAULTS = {
  relationshipType: "",
  isPrimaryContact: false,
  mayReceiveMessages: false,
  mayAppearInPromos: false,
  permittedAccess: [...GUARDIAN_ACCESS_AREAS] as string[],
};
