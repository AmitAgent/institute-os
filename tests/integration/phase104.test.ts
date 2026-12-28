import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBatch } from "@/modules/academics-coaching/batches";
import { createCourse } from "@/modules/academics-coaching/courses";
import {
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
} from "@/modules/academics-school";
import { shiftDay } from "@/modules/attendance";
import { createProgram, offerProgramAtBranch } from "@/modules/organisation";
import {
  canImportStudents,
  importStudents,
  listImportGroups,
  previewImport,
} from "@/modules/student-import";
import {
  createGuardian,
  getGuardian,
  updateGuardian,
} from "@/modules/students/guardians";
import { listLinksForStudent } from "@/modules/students/links";
import {
  createStudent,
  getStudent,
  updateStudent,
} from "@/modules/students/students";
import { messages } from "@/lib/messages";
import { educationWorld, type EducationWorld } from "./education-setup";

/** Phase 104 (ADR-0104): importing a student list, on a real database. */
let w: EducationWorld;
const p = messages.studentImport.problems;
const HEAD =
  "Student name,Date of birth,Gender,Class,Admission number,Guardian name,Relation,Phone,Email";
const file = (...rows: string[]) => Buffer.from([HEAD, ...rows].join("\n"));
const row = (
  over: Partial<
    Record<
      "name" | "dob" | "group" | "adm" | "guardian" | "phone" | "email",
      string
    >
  > = {},
) =>
  [
    over.name ?? "Asha Verma",
    over.dob ?? "30/06/2014",
    "Female",
    over.group ?? "Class 5 A",
    over.adm ?? "",
    over.guardian ?? "Sunita Verma",
    "Mother",
    over.phone ?? "9876543210",
    over.email ?? "",
  ].join(",");

const TABLES =
  "students guardians student_guardians student_enrollments enrollment_history fee_accounts enrollment_placements enrollment_batch_assignments audit_logs".split(
    " ",
  );
const counts = async () => {
  const result: Record<string, number> = {};
  for (const table of TABLES)
    result[table] = (
      await w.sql<{ n: number }>(`select count(*)::int as n from ${table}`)
    )[0]!.n;
  return result;
};
const problems = async (...rows: string[]) => {
  const result = await previewImport(w.handle.db, w.ctx.owner, file(...rows));
  if (result.status !== "problems") throw new Error(result.status);
  return result.problems.map((x) => [x.number, ...x.problems]);
};
const importAll = async (bytes: Buffer, context = w.ctx.owner) => {
  const ready = await previewImport(w.handle.db, context, bytes);
  if (ready.status !== "ready") throw new Error(JSON.stringify(ready));
  return importStudents(w.handle.db, context, bytes, ready.fingerprint);
};

beforeAll(async () => {
  w = await educationWorld("p104");
  const { owner } = w.ctx;
  const db = w.handle.db;
  const coaching = await createProgram(db, owner, {
    code: "coaching",
    name: "Coaching",
    academicModel: "coaching",
  });
  const pair = await offerProgramAtBranch(db, owner, {
    branchId: w.ids.north!,
    programId: coaching.id,
  });
  const course = await createCourse(db, owner, {
    branchProgramId: pair.id,
    name: "NEET",
  });
  w.ids.batch = (
    await createBatch(db, owner, {
      courseId: course.id,
      name: "Morning",
      capacity: 2,
      slots: [{ weekday: 1, startsAt: "07:00", endsAt: "08:00" }],
    })
  ).id;
  // The same class at the other branch, and next year's 5A: only one of three "5 A" is this year's in North.
  const north6 = await createSchoolClass(db, owner, {
    branchProgramId: w.ids.pNorth!,
    name: "Class 6",
  });
  const south = await createSchoolClass(db, owner, {
    branchProgramId: w.ids.pSouth!,
    name: "Class 6",
  });
  const next = await createAcademicYear(db, owner, {
    name: "Next year",
    startsOn: shiftDay(w.today, 201),
    endsOn: shiftDay(w.today, 500),
  });
  for (const [classId, academicYearId] of [
    [north6.id, w.ids.year!],
    [south.id, w.ids.year!],
    [w.ids.class5!, next.id],
  ] as const)
    await createSchoolSection(db, owner, {
      classId,
      academicYearId,
      name: "A",
    });
}, 120_000);
afterAll(() => w?.close());

describe("who may import, and into what", () => {
  it("needs every branch and the permissions of the work it replaces", async () => {
    expect(canImportStudents(w.ctx.owner)).toBe(true);
    for (const context of [
      w.ctx.coordinator,
      w.ctx.accountant,
      w.ctx.teacherA,
    ]) {
      expect(canImportStudents(context)).toBe(false);
      await expect(
        previewImport(w.handle.db, context, file(row())),
      ).rejects.toThrow();
      await expect(
        importStudents(w.handle.db, context, file(row()), ""),
      ).rejects.toThrow();
      await expect(listImportGroups(w.handle.db, context)).rejects.toThrow();
    }
  });

  it("offers this year's classes and the batches, each with a name of its own", async () => {
    expect(await listImportGroups(w.handle.db, w.ctx.owner)).toEqual({
      yearName: "Current year",
      labels: [
        "Class 5 A",
        "Class 5 B",
        "Class 6 A - North",
        "Class 6 A - South",
        "Morning",
      ],
    });
    // Another institute has none of them.
    expect(await listImportGroups(w.handle.db, w.ctx.ownerBeta)).toEqual({
      yearName: null,
      labels: [],
    });
  });
});

describe("the check", () => {
  it("finds unknown and unclear classes, full batches and children given twice, and saves nothing", async () => {
    const before = await counts();
    expect(
      await problems(
        row(),
        row({ name: "asha  VERMA", phone: "9000000001" }),
        row({ name: "B", group: "Class 9 A" }),
        row({ name: "C", group: "6A" }),
        row({ name: "D", group: "NEET Morning" }),
        row({ name: "E", group: "morning" }),
        row({ name: "F", group: "Morning - North" }),
        row({ name: "G", adm: "X/1" }),
        row({ name: "H", adm: "x/1" }),
        row({ name: "I", adm: "ADM-9999999" }),
      ),
    ).toEqual([
      [3, p.studentTwice.replace("{row}", "2")],
      [4, p.groupUnknown.replace("{value}", "Class 9 A")],
      [
        5,
        p.groupUnclear
          .replace("{value}", "6A")
          .replace("{options}", "Class 6 A - North, Class 6 A - South"),
      ],
      [8, p.groupFull.replace("{group}", "Morning").replace("{free}", "2")],
      [
        10,
        p.admissionNumberTwice.replace("{value}", "x/1").replace("{row}", "9"),
      ],
      [11, p.admissionNumberTooHigh.replace("{value}", "ADM-9999999")],
    ]);
    const ready = await previewImport(w.handle.db, w.ctx.owner, file(row()));
    expect(ready).toMatchObject({ status: "ready", summary: { students: 1 } });
    expect(await counts()).toEqual(before);
  });

  it("shows everything that is wrong with a row at once, also when a value is missing", async () => {
    const seen = await problems(
      row(),
      row({ phone: "12345", group: "Class 9 A" }),
    );
    expect(seen).toEqual([
      [
        3,
        p.phone.replace("{value}", "12345"),
        p.groupUnknown.replace("{value}", "Class 9 A"),
        p.studentTwice.replace("{row}", "2"),
      ],
    ]);
  });

  it("with one wrong row, pressing import by force imports nothing", async () => {
    const before = await counts();
    const bytes = file(row({ name: "Fine" }), row({ name: "Bad", group: "?" }));
    const { createHash } = await import("node:crypto");
    const result = await importStudents(
      w.handle.db,
      w.ctx.owner,
      bytes,
      createHash("sha256").update(bytes).digest("hex"),
    );
    expect(result.status).toBe("problems");
    expect(await counts()).toEqual(before);
  });

  it("imports only the very file that was checked", async () => {
    const before = await counts();
    const checked = await previewImport(w.handle.db, w.ctx.owner, file(row()));
    if (checked.status !== "ready") throw new Error();
    const other = await importStudents(
      w.handle.db,
      w.ctx.owner,
      file(row({ name: "Someone Else" })),
      checked.fingerprint,
    );
    expect(other.status).toBe("ready");
    expect(await counts()).toEqual(before);
  });
});

describe("the import", () => {
  it("makes students, one guardian for a family, links, enrollments, places, numbers and the log", async () => {
    const db = w.handle.db;
    const known = await createGuardian(db, w.ctx.owner, {
      fullName: "Anil Rao",
      phone: "+91 90000 00009",
    });
    const before = await counts();
    const result = await importAll(
      file(
        row({ email: "sunita@example.com" }),
        row({ name: "Ravi Verma", group: "5-B", adm: "2024/17" }),
        row({
          name: "Kiran Rao",
          group: "Morning",
          guardian: "anil rao",
          phone: "9000000009",
        }),
        row({
          name: "Own Number",
          adm: "ADM-00500",
          guardian: "Other",
          phone: "9000000008",
        }),
      ),
    );
    expect(result).toEqual({
      status: "done",
      summary: {
        students: 4,
        newGuardians: 2,
        knownGuardians: 1,
        groups: [
          { label: "Class 5 A", students: 2 },
          { label: "Class 5 B", students: 1 },
          { label: "Morning", students: 1 },
        ],
      },
    });
    const after = await counts();
    const added = Object.fromEntries(
      TABLES.map((t) => [t, after[t]! - before[t]!]),
    );
    expect(added).toEqual({
      students: 4,
      guardians: 2,
      student_guardians: 4,
      student_enrollments: 4,
      enrollment_history: 4,
      fee_accounts: 4,
      enrollment_placements: 3,
      enrollment_batch_assignments: 1,
      // 4 students, 2 numbers, 2 guardians, 4 links, 4 enrollments, 4 fee accounts, 4 places, 1 import.
      audit_logs: 25,
    });

    const rows = await w.sql<Record<string, string>>(
      `select s.id, s.full_name, s.admission_number, s.gender, s.date_of_birth::text as dob, sec.name as section,
         b.name as batch, e.status, g.id as guardian
       from students s join student_enrollments e on e.student_id = s.id
       join student_guardians l on l.student_id = s.id join guardians g on g.id = l.guardian_id
       left join enrollment_placements pl on pl.enrollment_id = e.id and pl.academic_year_id = '${w.ids.year}'
       left join school_sections sec on sec.id = pl.section_id
       left join enrollment_batch_assignments a on a.enrollment_id = e.id
       left join coaching_batches b on b.id = a.batch_id
       where s.gender is not null order by s.full_name`,
    );
    const [asha, kiran, own, ravi] = rows;
    expect(asha).toMatchObject({
      full_name: "Asha Verma",
      gender: "female",
      dob: "2014-06-30",
      section: "A",
      status: "active",
    });
    expect(ravi).toMatchObject({ admission_number: "2024/17", section: "B" });
    expect(ravi!.guardian).toBe(asha!.guardian);
    expect(kiran).toMatchObject({ batch: "Morning", guardian: known.id });
    // The institute's own ADM-00500 moves our series on, so no later number can clash with it.
    expect(own!.admission_number).toBe("ADM-00500");
    expect([asha!.admission_number, kiran!.admission_number]).toEqual([
      "ADM-00501",
      "ADM-00502",
    ]);
    expect((await getGuardian(db, w.ctx.owner, asha!.guardian!)).email).toBe(
      "sunita@example.com",
    );

    // A link made by the import gives nothing until staff verify it, and no messages.
    const [link] = await listLinksForStudent(db, w.ctx.owner, asha!.id!);
    expect(link).toMatchObject({
      verificationStatus: "unverified",
      grantsAccess: false,
      isPrimaryContact: true,
      mayReceiveMessages: false,
      permittedAccess: [],
    });
    const [log] = await w.sql<{ new_values: object; actor_user_id: string }>(
      "select new_values, actor_user_id from audit_logs where action = 'students.imported'",
    );
    expect(log!.actor_user_id).toBe(w.ctx.owner.userId);
    expect(log!.new_values).toMatchObject({ students: 4, newGuardians: 2 });
    const [names] = await w.sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where new_values::text ~* 'verma|98765|example.com'",
    );
    expect(names!.n).toBe(0);
  });

  it("the same file again: every child is already here", async () => {
    const rows = await problems(
      row(),
      row({ name: "New Child", adm: "2024/17" }),
    );
    expect(rows).toEqual([
      [2, p.studentHere],
      [3, p.admissionNumberUsed.replace("{value}", "2024/17")],
    ]);
  });

  it("knows a child without a date of birth by the guardian's phone", async () => {
    const { id } = await createStudent(w.handle.db, w.ctx.owner, {
      fullName: "No Date",
      dateOfBirth: "",
    });
    await createGuardian(
      w.handle.db,
      w.ctx.owner,
      { fullName: "Parent", phone: "91 91111 11111" },
      { studentId: id, details: { relationshipType: "father" } },
    );
    expect(
      await problems(row({ name: "no date", phone: "9111111111" })),
    ).toEqual([[2, p.studentHere]]);
  });

  it("pressing import twice at the same moment imports once", async () => {
    const bytes = file(row({ name: "Double Click" }));
    // Checked once, then two imports: a second check could already see the first one's student.
    const ready = await previewImport(w.handle.db, w.ctx.owner, bytes);
    if (ready.status !== "ready") throw new Error(JSON.stringify(ready));
    const press = () =>
      importStudents(w.handle.db, w.ctx.owner, bytes, ready.fingerprint);
    const results = await Promise.all([press(), press()]);
    expect(results.map((r) => r.status).sort()).toEqual(["done", "problems"]);
  });

  it("does not see or touch another institute", async () => {
    // Beta has no classes, so nothing of alpha's can be named there.
    const result = await previewImport(
      w.handle.db,
      w.ctx.ownerBeta,
      file(row()),
    );
    expect(result).toMatchObject({
      status: "problems",
      problems: [
        { problems: [p.groupUnknown.replace("{value}", "Class 5 A")] },
      ],
    });
  });

  it("imports 2,000 students in one go", async () => {
    const many = Array.from({ length: 2_000 }, (_, i) =>
      row({
        name: `Child ${i}`,
        guardian: `Parent ${i}`,
        phone: String(8_000_000_000 + i),
      }),
    );
    const started = Date.now();
    const result = await importAll(file(...many));
    expect(result).toMatchObject({
      status: "done",
      summary: { students: 2_000, newGuardians: 2_000 },
    });
    expect(Date.now() - started).toBeLessThan(30_000);
  });
});

describe("gender and email on the usual screens", () => {
  it("are kept when a caller does not send them, and cleared when it sends them empty", async () => {
    const db = w.handle.db;
    const { owner } = w.ctx;
    const base = { fullName: "Form Child", dateOfBirth: "" };
    const { id } = await createStudent(db, owner, { ...base, gender: "male" });
    expect(await updateStudent(db, owner, id, base)).toEqual({
      changed: false,
    });
    expect((await getStudent(db, owner, id)).gender).toBe("male");
    await updateStudent(db, owner, id, { ...base, gender: "" });
    expect((await getStudent(db, owner, id)).gender).toBeNull();

    const person = { fullName: "Form Guardian", phone: "9222222222" };
    const g = await createGuardian(db, owner, {
      ...person,
      email: "A@Example.com",
    });
    await updateGuardian(db, owner, g.id, person);
    expect((await getGuardian(db, owner, g.id)).email).toBe("a@example.com");
    await updateGuardian(db, owner, g.id, { ...person, email: "" });
    expect((await getGuardian(db, owner, g.id)).email).toBeNull();
    await expect(
      updateGuardian(db, owner, g.id, { ...person, email: "nonsense" }),
    ).rejects.toThrow();
  });
});
