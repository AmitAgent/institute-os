import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { shiftDay } from "@/modules/attendance";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { myChildDocumentPdf, myChildDocuments } from "@/modules/parent-portal";
import {
  CertificateError,
  getStudentDocuments,
  initialsOf,
  issueCertificate,
  issueIdCard,
  revokeCertificate,
  staffDocumentPdfData,
  verifyDocument,
} from "@/modules/students/certificates";
import { renderDocumentPdf } from "@/modules/students/certificate-pdf";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 75 (ADR-0080): certificates and ID cards. Serials are gapless per institute; issued documents never change;
 * the public check shows nothing beyond initials, kind, dates and validity; a family downloads only its own child's.
 */
let w: EducationWorld;
let parent: AccessContext;
let otherParent: AccessContext;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };

const login = async (email: string, roleKey: string) => {
  const [user] = await w.sql<{ id: string }>(
    "insert into users (name, email) values ($1, $1) returning id",
    [email],
  );
  await grantMembershipUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id },
    script,
  );
  await assignRoleUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id, roleKey },
    script,
  );
  const result = await resolveAccess(db(), {
    userId: user!.id,
    tenantId: w.ids.alpha!,
  });
  if (!result.ok) throw new Error("no access");
  return result.context;
};

async function guardianOf(studentId: string | null, email: string) {
  const { id: guardianId } = await createGuardian(db(), w.ctx.owner, {
    fullName: `Parent ${email}`,
    phone: email.startsWith("a") ? "98765 43210" : "98765 43219",
  });
  if (studentId) {
    const { id: linkId } = await linkGuardian(db(), w.ctx.owner, {
      studentId,
      guardianId,
      details: {
        relationshipType: "mother",
        isPrimaryContact: true,
        mayReceiveMessages: false,
        permittedAccess: ["homework"],
      },
    });
    await verifyLink(db(), w.ctx.owner, linkId, "in_person");
  }
  const context = await login(email, "parent");
  await w.sql("update guardians set membership_id = $1 where id = $2", [
    context.membershipId,
    guardianId,
  ]);
  return context;
}

beforeAll(async () => {
  w = await educationWorld("p75");
  const [row] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [w.ids.enrollmentA],
  );
  w.ids.studentA = row!.student_id;
  parent = await guardianOf(w.ids.studentA, "a.parent@example.in");
  otherParent = await guardianOf(null, "z.parent@example.in");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

const bonafide = (ctx: AccessContext, body = "Aarav is a bonafide student.") =>
  issueCertificate(db(), ctx, {
    studentId: w.ids.studentA!,
    kind: "bonafide",
    title: "Bonafide certificate",
    body,
  });

describe("Phase 75: certificates and ID cards", () => {
  it("is off until the owner switches it on", async () => {
    await expect(bonafide(w.ctx.owner)).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("students.certificates");
  });

  it("issues gapless serials; refuses ranks, unfilled text and people without the permission", async () => {
    const year = w.today.slice(0, 4);
    const a = await bonafide(w.ctx.owner);
    const b = await bonafide(w.ctx.principal);
    expect([a.serial, b.serial]).toEqual([
      `CERT-${year}-0001`,
      `CERT-${year}-0002`,
    ]);
    w.ids.certA = a.id;
    w.ids.certB = b.id;
    await expect(bonafide(w.ctx.teacherA)).rejects.toBeInstanceOf(
      CertificateError,
    );
    await expect(bonafide(w.ctx.accountant)).rejects.toBeInstanceOf(
      CertificateError,
    );
    await expect(bonafide(w.ctx.coordinatorSouth)).rejects.toBeInstanceOf(
      CertificateError,
    );
    await expect(
      bonafide(w.ctx.owner, "Aarav ranked first in the class."),
    ).rejects.toThrow(/never ranks/);
    await expect(bonafide(w.ctx.owner, "Aarav took part in …")).rejects.toThrow(
      /Fill in/,
    );
    // A failed issue used no serial.
    const c = await bonafide(w.ctx.owner);
    expect(c.serial).toBe(`CERT-${year}-0003`);
  });

  it("an issued certificate never changes; revoking shows as not valid", async () => {
    await expect(
      w.sql("update certificates set body = 'x' where id = $1", [w.ids.certA]),
    ).rejects.toThrow(/only revoked/);
    await expect(
      w.sql("delete from certificates where id = $1", [w.ids.certA]),
    ).rejects.toThrow(/not deleted/);
    await revokeCertificate(db(), w.ctx.owner, w.ids.certB!, "Issued twice");
    await expect(
      revokeCertificate(db(), w.ctx.owner, w.ids.certB!, "again"),
    ).rejects.toThrow(/Already revoked/);
    const [codes] = await w.sql<{ a: string; b: string }>(
      `select (select verification_code from certificates where id = $1) as a,
              (select verification_code from certificates where id = $2) as b`,
      [w.ids.certA, w.ids.certB],
    );
    const ok = await verifyDocument(db(), w.ids.alpha!, codes!.a.toLowerCase());
    expect(ok).toEqual({
      document: "certificate",
      kind: "bonafide",
      title: "Bonafide certificate",
      institute: "Institute alpha",
      initials: "A. K.",
      issuedOn: w.today,
      validUntil: null,
      valid: true,
    });
    expect(JSON.stringify(ok)).not.toMatch(/Aarav|Kumarswamy/);
    expect((await verifyDocument(db(), w.ids.alpha!, codes!.b))!.valid).toBe(
      false,
    );
    // Another institute's website does not find it.
    expect(await verifyDocument(db(), w.ids.beta!, codes!.a)).toBeNull();
    expect(await verifyDocument(db(), w.ids.alpha!, "not a code")).toBeNull();
    expect(initialsOf("aarav  kumar swamy")).toBe("A. K. S.");
  });

  it("an ID card is replaced by the next one and both stay on record", async () => {
    await expect(
      issueIdCard(db(), w.ctx.owner, {
        studentId: w.ids.studentA!,
        validUntil: w.today,
      }),
    ).rejects.toThrow(/after today/);
    const first = await issueIdCard(db(), w.ctx.owner, {
      studentId: w.ids.studentA!,
      validUntil: shiftDay(w.today, 300),
    });
    const second = await issueIdCard(db(), w.ctx.owner, {
      studentId: w.ids.studentA!,
      validUntil: shiftDay(w.today, 365),
    });
    expect(second.cardNumber).toBe(`ID-${w.today.slice(0, 4)}-0002`);
    w.ids.card = second.id;
    const docs = (await getStudentDocuments(
      db(),
      w.ctx.owner,
      w.ids.studentA!,
    ))!;
    expect(docs.cards.map((c) => c.status)).toEqual(["active", "replaced"]);
    const [old] = await w.sql<{ code: string }>(
      "select verification_code as code from student_id_cards where id = $1",
      [first.id],
    );
    expect((await verifyDocument(db(), w.ids.alpha!, old!.code))!.valid).toBe(
      false,
    );
    const data = await staffDocumentPdfData(
      db(),
      w.ctx.owner,
      second.id,
      "id_card",
    );
    expect(data).toMatchObject({ kind: "id_card", active: true });
    expect(JSON.stringify(data)).not.toMatch(/90000|98765/); // no guardian phone
    const pdf = await renderDocumentPdf(data!, "https://alpha.example/verify");
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("a family downloads only its own child's valid documents", async () => {
    const mine = (await myChildDocuments(db(), parent, w.ids.studentA!))!;
    expect(mine.certificates).toHaveLength(2); // the revoked one is not listed
    expect(mine.card!.id).toBe(w.ids.card);
    expect(
      await myChildDocumentPdf(
        db(),
        parent,
        w.ids.studentA!,
        w.ids.certB!,
        "certificate",
      ),
    ).toBeNull();
    expect(
      await myChildDocumentPdf(
        db(),
        parent,
        w.ids.studentA!,
        w.ids.certA!,
        "certificate",
      ),
    ).toMatchObject({ kind: "certificate", revoked: false });
    expect(
      await myChildDocuments(db(), otherParent, w.ids.studentA!),
    ).toBeNull();
    expect(
      await myChildDocumentPdf(
        db(),
        otherParent,
        w.ids.studentA!,
        w.ids.certA!,
        "certificate",
      ),
    ).toBeNull();
  });
});
