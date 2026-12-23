"use server";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  CertificateError,
  issueCertificate,
  issueIdCard,
  revokeCertificate,
  revokeIdCard,
} from "@/modules/students/certificates";

/** Certificate and ID card actions (Phase 75). The service checks the permission, switch and branch again. */
const value = (form: FormData, name: string) => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};
const failure = (error: unknown): string => {
  if (error instanceof CertificateError) return error.message;
  if (error instanceof FeatureOffError) return messages.documents.off;
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check the form.";
  throw error;
};
const m = messages.documents;

async function run(form: FormData, work: () => Promise<string>) {
  await requirePermission("certificates.manage");
  let outcome: string;
  try {
    outcome = await work();
  } catch (error) {
    outcome = failure(error);
  }
  redirect(
    `/admin/students/${encodeURIComponent(value(form, "studentId"))}/certificates?outcome=${encodeURIComponent(outcome)}`,
  );
}

export async function issueCertificateAction(form: FormData) {
  const access = await requirePermission("certificates.manage");
  await run(form, async () => {
    const { serial } = await issueCertificate(getDb(), access, {
      studentId: value(form, "studentId"),
      kind: value(form, "kind") as never,
      title: value(form, "title"),
      body: value(form, "body"),
    });
    return m.issued.replace("{serial}", serial);
  });
}

export async function revokeCertificateAction(form: FormData) {
  const access = await requirePermission("certificates.manage");
  await run(form, async () => {
    await revokeCertificate(
      getDb(),
      access,
      value(form, "documentId"),
      value(form, "reason"),
    );
    return m.saved;
  });
}

export async function issueIdCardAction(form: FormData) {
  const access = await requirePermission("certificates.manage");
  await run(form, async () => {
    const { cardNumber } = await issueIdCard(getDb(), access, {
      studentId: value(form, "studentId"),
      validUntil: value(form, "validUntil"),
    });
    return m.issued.replace("{serial}", cardNumber);
  });
}

export async function revokeIdCardAction(form: FormData) {
  const access = await requirePermission("certificates.manage");
  await run(form, async () => {
    await revokeIdCard(
      getDb(),
      access,
      value(form, "documentId"),
      value(form, "reason"),
    );
    return m.saved;
  });
}
