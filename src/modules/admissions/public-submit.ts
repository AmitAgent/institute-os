import { and, eq, isNull } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { ENQUIRY_RATE_LIMITS } from "./constants";
import { buildConsentNotice } from "./consent";
import { hitRateLimit, purgeStaleCounters } from "./rate-limit";
import { hashForBucket, normalisePhoneForBucket } from "./visitor";
import { fieldErrorsFrom, publicEnquirySchema } from "./validators";

/**
 * Recording an enquiry from the PUBLIC form (Phase 09, ADR-0008). Anyone on the internet can reach this, so:
 *
 *  - the institute is the one the SERVER worked out from the request host (`tenantId`), never anything in the form;
 *  - a person is not involved: there is no session, no permission, and nothing here reads or returns an enquiry;
 *  - it creates an enquiry row and NOTHING else: no student, no guardian, no application, no message sent;
 *  - the branch and program a family names must be ones the public website lists, or the enquiry is refused;
 *  - nothing is logged here. Names, phone numbers and messages never go to a log or an audit row.
 *
 * The return value tells the caller what to show and carries no enquiry data. Unexpected failures throw.
 */
export type SubmitContext = {
  /** From the request host (ADR-0003). */
  tenantId: string;
  instituteName: string;
  /** The visitor's network address, if known. Only a keyed hash of it is ever stored. */
  visitorAddress: string | null;
  /** Key for the hashes. Not stored. */
  secret: string;
};

export type SubmitResult =
  | { ok: true }
  | { ok: false; reason: "invalid"; fieldErrors: Record<string, string> }
  | { ok: false; reason: "rate_limited" };

export async function submitPublicEnquiry(
  db: Database,
  context: SubmitContext,
  /** Whatever the browser sent. It is untrusted and is only ever read through `publicEnquirySchema`. */
  rawInput: unknown,
  honeypotValue: string | undefined,
): Promise<SubmitResult> {
  // 1. Bot trap. A filled hidden field means a script: answer exactly like a success, store and count nothing.
  if (honeypotValue !== undefined && honeypotValue.trim() !== "") {
    return { ok: true };
  }

  await purgeStaleCounters(db);

  // 2. Limits that apply to every post, valid or not.
  if (context.visitorAddress) {
    const byAddress = await hitRateLimit(
      db,
      context.tenantId,
      `enquiry-address:${hashForBucket(context.secret, "address", context.visitorAddress)}`,
      ENQUIRY_RATE_LIMITS.address,
    );
    if (!byAddress.allowed) return { ok: false, reason: "rate_limited" };
  }
  const byInstitute = await hitRateLimit(
    db,
    context.tenantId,
    "enquiry-institute",
    ENQUIRY_RATE_LIMITS.institute,
  );
  if (!byInstitute.allowed) return { ok: false, reason: "rate_limited" };

  // 3. Validate.
  const parsed = publicEnquirySchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "invalid",
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }
  const data = parsed.data;

  // 4. One phone number cannot fill the list.
  const byPhone = await hitRateLimit(
    db,
    context.tenantId,
    `enquiry-phone:${hashForBucket(context.secret, "phone", normalisePhoneForBucket(data.phone))}`,
    ENQUIRY_RATE_LIMITS.phone,
  );
  if (!byPhone.allowed) return { ok: false, reason: "rate_limited" };

  // 5. Turn the public codes into ids. Only listed, active rows of THIS institute count; anything else is refused
  //    with the same message as an unknown code, so the form reveals nothing about unlisted branches or programs.
  const fieldErrors: Record<string, string> = {};
  let branchId: string | null = null;
  let programId: string | null = null;
  if (data.branchCode) {
    const [row] = await db
      .select({ id: schema.branches.id })
      .from(schema.branches)
      .where(
        and(
          eq(schema.branches.tenantId, context.tenantId),
          eq(schema.branches.code, data.branchCode),
          eq(schema.branches.publicListed, true),
          isNull(schema.branches.archivedAt),
        ),
      );
    if (row) branchId = row.id;
    else fieldErrors.branchCode = "Choose from the list.";
  }
  if (data.programCode) {
    const [row] = await db
      .select({ id: schema.programs.id })
      .from(schema.programs)
      .where(
        and(
          eq(schema.programs.tenantId, context.tenantId),
          eq(schema.programs.code, data.programCode),
          eq(schema.programs.publicListed, true),
          isNull(schema.programs.archivedAt),
        ),
      );
    if (row) programId = row.id;
    else fieldErrors.programCode = "Choose from the list.";
  }
  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, reason: "invalid", fieldErrors };
  }

  // 6. Record it. Status, source and timestamps come from the database defaults.
  await db.insert(schema.admissionEnquiries).values({
    tenantId: context.tenantId,
    branchId,
    programId,
    childName: data.childName,
    guardianName: data.guardianName,
    phone: data.phone,
    message: data.message,
    consentNoticeText: buildConsentNotice(context.instituteName),
  });
  return { ok: true };
}
