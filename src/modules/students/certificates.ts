import { randomInt } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  CERTIFICATE_KINDS,
  type CertificateKind,
  type IdCardStatus,
  type SerialKind,
} from "@/lib/db/schema/certificates";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { checkWording } from "@/modules/education/parent-update-rules";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { institutionToday } from "@/modules/staff/assignments";

/**
 * Certificates and student ID cards (Phase 75, ADR-0080). `certificates.manage` issues and revokes them for a student
 * with an enrollment in a branch the person holds. Serials are gapless per institute, kind and year; every document has
 * a 10-character verification code that anyone can check on the institute's website, which shows only the institute,
 * the kind, the date, the student's initials and whether it is valid. Issued documents never change.
 */
export const CERTIFICATES_FLAG = "students.certificates" as const;
const cert = schema.certificates;
const card = schema.studentIdCards;
const idSchema = z.uuid();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export class CertificateError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "state" = "input",
  ) {
    super(message);
    this.name = "CertificateError";
  }
}

export function verificationCode(): string {
  let out = "";
  for (let i = 0; i < 10; i++) out += CODE_ALPHABET[randomInt(32)];
  return out;
}

/** "Aarav Kumarswamy" -> "A. K." (the only part of a name the public check shows). */
export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${[...p][0]!.toUpperCase()}.`)
    .join(" ");
}

/** Takes the next serial with a row lock, so two issues at once never share or skip a number. */
async function nextSerial(
  tx: DbExecutor,
  tenantId: string,
  kind: SerialKind,
  year: number,
): Promise<number> {
  const rows = await tx.execute<{ last: number }>(sql`
    insert into document_serials (tenant_id, kind, year, last) values (${tenantId}, ${kind}, ${year}, 1)
    on conflict (tenant_id, kind, year) do update set last = document_serials.last + 1
    returning last`);
  return rows.rows[0]!.last;
}

const pad = (n: number) => String(n).padStart(4, "0");

type StudentFacts = {
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
  enrollmentId: string;
  enrollmentStatus: string;
  branchId: string;
  branchName: string;
  programName: string;
  group: string | null;
};

/** The student's enrollments the person may act on (their branches), newest first. */
async function studentFacts(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
): Promise<StudentFacts[]> {
  if (!idSchema.safeParse(studentId).success) return [];
  const rows = await db.execute<{
    student_id: string;
    full_name: string;
    admission_number: string | null;
    enrollment_id: string;
    status: string;
    branch_id: string;
    branch_name: string;
    program_name: string;
    grp: string | null;
  }>(sql`
    select s.id as student_id, s.full_name, s.admission_number, e.id as enrollment_id, e.status, e.branch_id,
      b.name as branch_name, p.name as program_name,
      coalesce(
        (select c.name || ' ' || sec.name from enrollment_placements pl
          join school_sections sec on sec.tenant_id = pl.tenant_id and sec.id = pl.section_id
          join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
          where pl.tenant_id = e.tenant_id and pl.enrollment_id = e.id and pl.ended_at is null limit 1),
        (select bt.name from enrollment_batch_assignments ba
          join coaching_batches bt on bt.tenant_id = ba.tenant_id and bt.id = ba.batch_id
          where ba.tenant_id = e.tenant_id and ba.enrollment_id = e.id and ba.ended_at is null limit 1)) as grp
    from students s
    join student_enrollments e on e.tenant_id = s.tenant_id and e.student_id = s.id
      and e.status in ('active', 'completed')
    join branches b on b.tenant_id = e.tenant_id and b.id = e.branch_id
    join branch_programs bp on bp.tenant_id = e.tenant_id and bp.id = e.branch_program_id
    join programs p on p.tenant_id = bp.tenant_id and p.id = bp.program_id
    where s.tenant_id = ${tenantId} and s.id = ${studentId}
    order by e.status = 'active' desc, e.activated_at desc`);
  return rows.rows.map((r) => ({
    studentId: r.student_id,
    fullName: r.full_name,
    admissionNumber: r.admission_number,
    enrollmentId: r.enrollment_id,
    enrollmentStatus: r.status,
    branchId: r.branch_id,
    branchName: r.branch_name,
    programName: r.program_name,
    group: r.grp,
  }));
}

async function manageable(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<StudentFacts> {
  if (!can(context, "certificates.manage"))
    throw new CertificateError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, CERTIFICATES_FLAG);
  const facts = (await studentFacts(db, context.tenantId, studentId)).filter(
    (f) => canAccessBranch(context, f.branchId),
  );
  if (!facts.length) throw new CertificateError("Not found.", "not_found");
  return facts[0]!;
}

/** A plain starting text per kind; the issuer reads and edits it before issuing. */
export function defaultCertificateText(
  kind: CertificateKind,
  facts: Pick<
    StudentFacts,
    "fullName" | "programName" | "group" | "branchName"
  >,
  institute: string,
): { title: string; body: string } {
  const where = `${facts.programName}${facts.group ? `, ${facts.group}` : ""}`;
  switch (kind) {
    case "bonafide":
      return {
        title: "Bonafide certificate",
        body: `This is to certify that ${facts.fullName} is a bonafide student of ${institute} (${where}, ${facts.branchName}).`,
      };
    case "participation":
      return {
        title: "Certificate of participation",
        body: `${facts.fullName} took part in … at ${institute}.`,
      };
    case "achievement":
      return {
        title: "Certificate of achievement",
        body: `${facts.fullName} is recognised for … at ${institute}.`,
      };
    case "course_completion":
      return {
        title: "Course completion certificate",
        body: `${facts.fullName} has completed ${where} at ${institute}.`,
      };
  }
}

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  resourceType: string,
  resourceId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType,
    resourceId,
    newValues: values,
    requestId: context.requestId ?? null,
  });

// ------------------------------------------------------------- certificates

export const certificateSchema = z.object({
  studentId: z.uuid("Choose a student."),
  kind: z.enum(CERTIFICATE_KINDS, "Choose a kind."),
  title: z.string().trim().min(1, "Give a title.").max(120),
  body: z
    .string()
    .trim()
    .min(1, "Write the text.")
    .max(800, "At most 800 characters.")
    .refine((t) => !t.includes("…"), "Fill in the … in the text."),
});

export async function issueCertificate(
  db: Database,
  context: AccessContext,
  input: z.input<typeof certificateSchema>,
): Promise<{ id: string; serial: string }> {
  const d = certificateSchema.parse(input);
  const facts = await manageable(db, context, d.studentId);
  if (checkWording(d.title, d.body).some((p) => p !== "machine_as_fact"))
    throw new CertificateError(
      "A certificate says what the student did; it never ranks or compares them with others, or labels them.",
    );
  const today = await institutionToday(db, context.tenantId);
  const year = Number(today.slice(0, 4));
  return db.transaction(async (tx) => {
    const serial = `CERT-${year}-${pad(await nextSerial(tx, context.tenantId, "certificate", year))}`;
    const [row] = await tx
      .insert(cert)
      .values({
        tenantId: context.tenantId,
        studentId: d.studentId,
        enrollmentId: facts.enrollmentId,
        kind: d.kind,
        title: d.title,
        body: d.body,
        issuedOn: today,
        serial,
        verificationCode: verificationCode(),
        issuedByUserId: context.userId,
      })
      .returning({ id: cert.id });
    await audit(tx, context, "certificate.issued", "certificate", row!.id, {
      kind: d.kind,
      serial,
    });
    return { id: row!.id, serial };
  });
}

export async function revokeCertificate(
  db: Database,
  context: AccessContext,
  id: string,
  reason: string,
): Promise<void> {
  if (!idSchema.safeParse(id).success)
    throw new CertificateError("Not found.", "not_found");
  const why = z.string().trim().min(1, "Give a reason.").max(300).parse(reason);
  const [row] = await db
    .select({ studentId: cert.studentId, revokedAt: cert.revokedAt })
    .from(cert)
    .where(and(eq(cert.tenantId, context.tenantId), eq(cert.id, id)));
  if (!row) throw new CertificateError("Not found.", "not_found");
  await manageable(db, context, row.studentId);
  if (row.revokedAt) throw new CertificateError("Already revoked.", "state");
  await db.transaction(async (tx) => {
    await tx
      .update(cert)
      .set({
        revokedAt: new Date(),
        revokedReason: why,
        revokedByUserId: context.userId,
      })
      .where(and(eq(cert.tenantId, context.tenantId), eq(cert.id, id)));
    await audit(tx, context, "certificate.revoked", "certificate", id, {
      reason: why,
    });
  });
}

// ----------------------------------------------------------------- ID cards

export const idCardSchema = z.object({
  studentId: z.uuid("Choose a student."),
  validUntil: z.iso.date("Choose a date."),
});

/** Issues a card for the student's active enrollment; an active card is replaced (kept, marked replaced). */
export async function issueIdCard(
  db: Database,
  context: AccessContext,
  input: z.input<typeof idCardSchema>,
): Promise<{ id: string; cardNumber: string }> {
  const d = idCardSchema.parse(input);
  const facts = await manageable(db, context, d.studentId);
  if (facts.enrollmentStatus !== "active")
    throw new CertificateError(
      "An ID card is only for a student with an active enrollment.",
    );
  const today = await institutionToday(db, context.tenantId);
  if (d.validUntil <= today)
    throw new CertificateError("The card must be valid after today.");
  const year = Number(today.slice(0, 4));
  return db.transaction(async (tx) => {
    const replaced = await tx
      .update(card)
      .set({ status: "replaced", endedReason: "A new card was issued." })
      .where(
        and(
          eq(card.tenantId, context.tenantId),
          eq(card.studentId, d.studentId),
          eq(card.status, "active"),
        ),
      )
      .returning({ id: card.id });
    const cardNumber = `ID-${year}-${pad(await nextSerial(tx, context.tenantId, "id_card", year))}`;
    const [row] = await tx
      .insert(card)
      .values({
        tenantId: context.tenantId,
        studentId: d.studentId,
        enrollmentId: facts.enrollmentId,
        cardNumber,
        validUntil: d.validUntil,
        verificationCode: verificationCode(),
        issuedByUserId: context.userId,
        issuedOn: today,
      })
      .returning({ id: card.id });
    await audit(tx, context, "id_card.issued", "student_id_card", row!.id, {
      cardNumber,
      replaced: replaced.map((r) => r.id),
    });
    return { id: row!.id, cardNumber };
  });
}

export async function revokeIdCard(
  db: Database,
  context: AccessContext,
  id: string,
  reason: string,
): Promise<void> {
  if (!idSchema.safeParse(id).success)
    throw new CertificateError("Not found.", "not_found");
  const why = z.string().trim().min(1, "Give a reason.").max(300).parse(reason);
  const [row] = await db
    .select({ studentId: card.studentId, status: card.status })
    .from(card)
    .where(and(eq(card.tenantId, context.tenantId), eq(card.id, id)));
  if (!row) throw new CertificateError("Not found.", "not_found");
  await manageable(db, context, row.studentId);
  if (row.status !== "active")
    throw new CertificateError("This card is no longer active.", "state");
  await db.transaction(async (tx) => {
    await tx
      .update(card)
      .set({ status: "revoked", endedReason: why })
      .where(and(eq(card.tenantId, context.tenantId), eq(card.id, id)));
    await audit(tx, context, "id_card.revoked", "student_id_card", id, {
      reason: why,
    });
  });
}

// ------------------------------------------------------------------ reading

export type StudentDocuments = {
  student: { id: string; fullName: string };
  defaults: Record<CertificateKind, { title: string; body: string }>;
  certificates: {
    id: string;
    kind: CertificateKind;
    title: string;
    serial: string;
    issuedOn: string;
    revokedReason: string | null;
  }[];
  cards: {
    id: string;
    cardNumber: string;
    issuedOn: string;
    validUntil: string;
    status: IdCardStatus;
    endedReason: string | null;
  }[];
  canIssueCard: boolean;
};

export async function getStudentDocuments(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<StudentDocuments | null> {
  if (!(await isFeatureEnabled(db, context.tenantId, CERTIFICATES_FLAG)))
    return null;
  let facts: StudentFacts;
  try {
    facts = await manageable(db, context, studentId);
  } catch (error) {
    if (error instanceof CertificateError) return null;
    throw error;
  }
  const [tenant] = await db
    .select({ name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, context.tenantId));
  const [certs, cards] = await Promise.all([
    db
      .select()
      .from(cert)
      .where(
        and(eq(cert.tenantId, context.tenantId), eq(cert.studentId, studentId)),
      )
      .orderBy(desc(cert.createdAt)),
    db
      .select()
      .from(card)
      .where(
        and(eq(card.tenantId, context.tenantId), eq(card.studentId, studentId)),
      )
      .orderBy(desc(card.createdAt)),
  ]);
  return {
    student: { id: studentId, fullName: facts.fullName },
    defaults: Object.fromEntries(
      CERTIFICATE_KINDS.map((k) => [
        k,
        defaultCertificateText(k, facts, tenant!.name),
      ]),
    ) as StudentDocuments["defaults"],
    certificates: certs.map((c) => ({
      id: c.id,
      kind: c.kind,
      title: c.title,
      serial: c.serial,
      issuedOn: c.issuedOn,
      revokedReason: c.revokedReason,
    })),
    cards: cards.map((c) => ({
      id: c.id,
      cardNumber: c.cardNumber,
      issuedOn: c.issuedOn,
      validUntil: c.validUntil,
      status: c.status,
      endedReason: c.endedReason,
    })),
    canIssueCard: facts.enrollmentStatus === "active",
  };
}

// ------------------------------------------------------------- verification

export type Verification = {
  document: "certificate" | "id_card";
  kind: CertificateKind | null;
  title: string | null;
  institute: string;
  initials: string;
  issuedOn: string;
  validUntil: string | null;
  valid: boolean;
};

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{10}$/);

/**
 * The public check (no sign-in): by code, within the institute that owns the website's host. Shows the institute, the
 * kind, the dates, the initials and whether it is valid; nothing else about the student.
 */
export async function verifyDocument(
  db: Database,
  tenantId: string,
  code: string,
): Promise<Verification | null> {
  const parsed = codeSchema.safeParse(code);
  if (!parsed.success) return null;
  if (!(await isFeatureEnabled(db, tenantId, CERTIFICATES_FLAG))) return null;
  const today = await institutionToday(db, tenantId);
  const [tenant] = await db
    .select({ name: schema.tenants.name })
    .from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId));
  const st = schema.students;
  const [c] = await db
    .select({
      kind: cert.kind,
      title: cert.title,
      issuedOn: cert.issuedOn,
      revokedAt: cert.revokedAt,
      name: st.fullName,
    })
    .from(cert)
    .innerJoin(
      st,
      and(eq(st.tenantId, cert.tenantId), eq(st.id, cert.studentId)),
    )
    .where(
      and(eq(cert.tenantId, tenantId), eq(cert.verificationCode, parsed.data)),
    );
  if (c)
    return {
      document: "certificate",
      kind: c.kind,
      title: c.title,
      institute: tenant!.name,
      initials: initialsOf(c.name),
      issuedOn: c.issuedOn,
      validUntil: null,
      valid: c.revokedAt === null,
    };
  const [i] = await db
    .select({
      issuedOn: card.issuedOn,
      validUntil: card.validUntil,
      status: card.status,
      name: st.fullName,
    })
    .from(card)
    .innerJoin(
      st,
      and(eq(st.tenantId, card.tenantId), eq(st.id, card.studentId)),
    )
    .where(
      and(eq(card.tenantId, tenantId), eq(card.verificationCode, parsed.data)),
    );
  if (!i) return null;
  return {
    document: "id_card",
    kind: null,
    title: null,
    institute: tenant!.name,
    initials: initialsOf(i.name),
    issuedOn: i.issuedOn,
    validUntil: i.validUntil,
    valid: i.status === "active" && i.validUntil >= today,
  };
}

// --------------------------------------------------------------------- PDFs

export type CertificatePdfData = {
  kind: "certificate";
  institute: string;
  title: string;
  body: string;
  serial: string;
  issuedOn: string;
  code: string;
  revoked: boolean;
};
export type IdCardPdfData = {
  kind: "id_card";
  institute: string;
  instituteContact: string;
  fullName: string;
  admissionNumber: string | null;
  group: string;
  cardNumber: string;
  validUntil: string;
  code: string;
  active: boolean;
};

async function pdfFacts(
  db: Database,
  tenantId: string,
  documentId: string,
  type: "certificate" | "id_card",
  studentId: string | null,
): Promise<{
  studentId: string;
  data: CertificatePdfData | IdCardPdfData;
} | null> {
  if (!idSchema.safeParse(documentId).success) return null;
  const [tenant] = await db
    .select({
      name: schema.tenants.name,
      phone: schema.tenantSettings.contactPhone,
    })
    .from(schema.tenants)
    .leftJoin(
      schema.tenantSettings,
      eq(schema.tenantSettings.tenantId, schema.tenants.id),
    )
    .where(eq(schema.tenants.id, tenantId));
  if (type === "certificate") {
    const [c] = await db
      .select()
      .from(cert)
      .where(and(eq(cert.tenantId, tenantId), eq(cert.id, documentId)));
    if (!c || (studentId && c.studentId !== studentId)) return null;
    return {
      studentId: c.studentId,
      data: {
        kind: "certificate",
        institute: tenant!.name,
        title: c.title,
        body: c.body,
        serial: c.serial,
        issuedOn: c.issuedOn,
        code: c.verificationCode,
        revoked: c.revokedAt !== null,
      },
    };
  }
  const [i] = await db
    .select()
    .from(card)
    .where(and(eq(card.tenantId, tenantId), eq(card.id, documentId)));
  if (!i || (studentId && i.studentId !== studentId)) return null;
  const facts = (await studentFacts(db, tenantId, i.studentId)).find(
    (f) => f.enrollmentId === i.enrollmentId,
  );
  if (!facts) return null;
  return {
    studentId: i.studentId,
    data: {
      kind: "id_card",
      institute: tenant!.name,
      instituteContact: tenant!.phone ?? "",
      fullName: facts.fullName,
      admissionNumber: facts.admissionNumber,
      group: [facts.programName, facts.group].filter(Boolean).join(" · "),
      cardNumber: i.cardNumber,
      validUntil: i.validUntil,
      code: i.verificationCode,
      active: i.status === "active",
    },
  };
}

/** Staff: the document's data for the PDF, or null. Audited. */
export async function staffDocumentPdfData(
  db: Database,
  context: AccessContext,
  documentId: string,
  type: "certificate" | "id_card",
): Promise<CertificatePdfData | IdCardPdfData | null> {
  if (!(await isFeatureEnabled(db, context.tenantId, CERTIFICATES_FLAG)))
    return null;
  const found = await pdfFacts(db, context.tenantId, documentId, type, null);
  if (!found) return null;
  try {
    await manageable(db, context, found.studentId);
  } catch (error) {
    if (error instanceof CertificateError) return null;
    throw error;
  }
  await audit(
    db,
    context,
    `${type}.downloaded`,
    type === "certificate" ? "certificate" : "student_id_card",
    documentId,
  );
  return found.data;
}

/**
 * Family: one of this child's documents. NOT permission-checked: called only by the parent portal, which takes the
 * student from the guardian's own verified link.
 */
export async function familyDocumentPdfData(
  db: Database,
  tenantId: string,
  studentId: string,
  documentId: string,
  type: "certificate" | "id_card",
): Promise<CertificatePdfData | IdCardPdfData | null> {
  if (!(await isFeatureEnabled(db, tenantId, CERTIFICATES_FLAG))) return null;
  const found = await pdfFacts(db, tenantId, documentId, type, studentId);
  if (!found) return null;
  if (found.data.kind === "certificate" && found.data.revoked) return null;
  if (found.data.kind === "id_card" && !found.data.active) return null;
  return found.data;
}

/** Family: the child's valid certificates and active card, for the portal list. */
export async function familyDocuments(
  db: Database,
  tenantId: string,
  studentId: string,
): Promise<{
  certificates: { id: string; title: string; issuedOn: string }[];
  card: { id: string; validUntil: string } | null;
} | null> {
  if (!(await isFeatureEnabled(db, tenantId, CERTIFICATES_FLAG))) return null;
  const [certs, cards] = await Promise.all([
    db
      .select({ id: cert.id, title: cert.title, issuedOn: cert.issuedOn })
      .from(cert)
      .where(
        and(
          eq(cert.tenantId, tenantId),
          eq(cert.studentId, studentId),
          sql`${cert.revokedAt} is null`,
        ),
      )
      .orderBy(desc(cert.issuedOn)),
    db
      .select({ id: card.id, validUntil: card.validUntil })
      .from(card)
      .where(
        and(
          eq(card.tenantId, tenantId),
          eq(card.studentId, studentId),
          inArray(card.status, ["active"]),
        ),
      ),
  ]);
  return { certificates: certs, card: cards[0] ?? null };
}
