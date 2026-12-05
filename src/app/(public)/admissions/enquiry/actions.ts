"use server";
import { headers } from "next/headers";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { HONEYPOT_FIELD } from "@/modules/admissions/constants";
import type { EnquiryFormState } from "@/modules/admissions/form-state";
import { submitPublicEnquiry } from "@/modules/admissions/public-submit";
import { safeErrorSummary } from "@/modules/admissions/safe-log";
import { rateLimitSecret } from "@/modules/admissions/secret";
import { clientAddressFromHeaders } from "@/modules/admissions/visitor";
import { requireTenant } from "@/modules/tenancy/current";

/**
 * The public enquiry action (Phase 09, ADR-0008). Open to anyone, so it takes NOTHING about who the institute is
 * from the form: the tenant is the one the server resolved from the request host (ADR-0003). It returns only what
 * the form needs to show, never an enquiry or an id, and it never logs what the family typed.
 */
const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : undefined;
};

const FIELDS = [
  "childName",
  "guardianName",
  "phone",
  "message",
  "programCode",
  "branchCode",
] as const;

export async function submitEnquiryAction(
  _previous: EnquiryFormState,
  form: FormData,
): Promise<EnquiryFormState> {
  const tenant = await requireTenant();
  // What the person typed, handed back so a failed send does not lose it. The trap field is never echoed.
  const values: Record<string, string> = {};
  for (const key of FIELDS) values[key] = text(form, key) ?? "";
  if (form.get("consent") === "on") values.consent = "on";

  try {
    const result = await submitPublicEnquiry(
      getDb(),
      {
        tenantId: tenant.id,
        instituteName: tenant.name,
        visitorAddress: clientAddressFromHeaders(await headers()),
        secret: rateLimitSecret(),
      },
      {
        childName: text(form, "childName"),
        guardianName: text(form, "guardianName"),
        phone: text(form, "phone"),
        message: text(form, "message"),
        programCode: text(form, "programCode"),
        branchCode: text(form, "branchCode"),
        consent: form.get("consent") === "on",
      },
      text(form, HONEYPOT_FIELD),
    );
    if (result.ok) return { status: "success" };
    if (result.reason === "rate_limited") {
      return {
        status: "error",
        message: messages.admissions.rateLimited,
        fieldErrors: {},
        values,
      };
    }
    return {
      status: "error",
      message: messages.admissions.checkFields,
      fieldErrors: result.fieldErrors,
      values,
    };
  } catch (error) {
    // Only the kind of error and its PostgreSQL code: the error object itself carries the family's details.
    console.error(
      "[admissions] enquiry could not be saved",
      safeErrorSummary(error),
    );
    return {
      status: "error",
      message: messages.admissions.genericError,
      fieldErrors: {},
      values,
    };
  }
}
