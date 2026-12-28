import { and, eq, inArray, sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import { messages } from "@/lib/messages";
import type { DbExecutor } from "@/modules/audit";
import { nameKey, phoneKey } from "@/modules/students/guardians";
import { groupKey, type ImportGroup } from "./groups";
import type { ImportRow, PartlyRead, RowProblem, WrongRow } from "./rows";

const m = messages.studentImport.problems;

/** Our own numbers look like this (ADR-0010). Above the limit one typing mistake would use up the series. */
const OWN_NUMBER = /^ADM-(\d{5,})$/;
const OWN_NUMBER_LIMIT = 999_999;
export const ownNumber = (admissionNumber: string | null): number | null => {
  const match = OWN_NUMBER.exec(admissionNumber?.toUpperCase() ?? "");
  return match ? Number(match[1]) : null;
};

export type PlannedGuardian = {
  /** Set when this person is already in the institute's list of guardians. */
  existingId: string | null;
  fullName: string;
  phone: string;
  email: string | null;
};
export type PlannedStudent = {
  row: ImportRow;
  group: ImportGroup;
  guardian: PlannedGuardian;
};
export type ImportPlan = {
  students: PlannedStudent[];
  problems: RowProblem[];
};

const personKey = (name: string, rest: string) => `${nameKey(name)}|${rest}`;

/**
 * Checks readable rows against the institute's records: the class or batch exists and has a seat, the child is not here
 * already, the admission number is free (Phase 104, ADR-0104). Brothers and sisters share one guardian: the same name and
 * the same phone number is the same person, the rule for guardians everywhere (students/guardians.ts).
 *
 * `wrongRows` already have a problem; the values they do have are checked too, so nobody corrects a file twice.
 */
export async function planImport(
  db: DbExecutor,
  tenantId: string,
  complete: ImportRow[],
  groups: ImportGroup[],
  wrongRows: WrongRow[] = [],
): Promise<ImportPlan> {
  const checks: {
    read: PartlyRead;
    /** The same row, when nothing is missing in it. */
    row: ImportRow | null;
    name: string;
    found: string[];
  }[] = [
    ...complete.map((row) => ({
      read: row,
      row,
      name: row.studentName,
      found: [],
    })),
    ...wrongRows.map(({ read, name, problems }) => ({
      read,
      row: null,
      name,
      found: problems,
    })),
  ].sort((a, b) => a.read.number - b.read.number);
  const rows = checks.map((c) => c.read);
  if (rows.length === 0) return { students: [], problems: [] };
  const s = schema.students;
  const g = schema.guardians;
  const link = schema.studentGuardians;
  const storedName = (column: typeof s.fullName | typeof g.fullName) =>
    sql`lower(regexp_replace(btrim(${column}), '[[:space:]]+', ' ', 'g'))`;
  const storedPhone = sql<string>`right(regexp_replace(${g.phone}, '[^0-9]', '', 'g'), 10)`;
  /** Never empty: an empty list is not valid SQL here. */
  const unique = (values: string[]) =>
    values.length ? [...new Set(values)] : [""];

  // Three separate reads, one after another: a transaction has one connection.
  const sameName = await db
    .select({
      fullName: s.fullName,
      dateOfBirth: s.dateOfBirth,
      guardianPhone: storedPhone,
    })
    .from(s)
    .leftJoin(
      link,
      and(eq(link.tenantId, s.tenantId), eq(link.studentId, s.id)),
    )
    .leftJoin(g, and(eq(g.tenantId, link.tenantId), eq(g.id, link.guardianId)))
    .where(
      and(
        eq(s.tenantId, tenantId),
        inArray(
          storedName(s.fullName),
          unique(
            rows.flatMap((r) =>
              r.studentName ? [nameKey(r.studentName)] : [],
            ),
          ),
        ),
      ),
    );
  const numbers = rows.flatMap((r) =>
    r.admissionNumber ? [r.admissionNumber.toLowerCase()] : [],
  );
  const usedNumbers = new Set(
    numbers.length
      ? (
          await db
            .select({ number: s.admissionNumber })
            .from(s)
            .where(
              and(
                eq(s.tenantId, tenantId),
                inArray(sql`lower(${s.admissionNumber})`, unique(numbers)),
              ),
            )
        ).map((r) => r.number!.toLowerCase())
      : [],
  );
  const knownGuardians = await db
    .select({ id: g.id, fullName: g.fullName, phone: g.phone })
    .from(g)
    .where(
      and(
        eq(g.tenantId, tenantId),
        inArray(
          storedPhone,
          unique(rows.flatMap((r) => (r.phone ? [phoneKey(r.phone)] : []))),
        ),
      ),
    );

  /** Children here already, by name with date of birth, and by name with a guardian's phone when no date is recorded. */
  const here = new Set<string>();
  for (const row of sameName) {
    if (row.dateOfBirth) here.add(personKey(row.fullName, row.dateOfBirth));
    else if (row.guardianPhone)
      here.add(personKey(row.fullName, row.guardianPhone));
  }
  const guardians = new Map<string, PlannedGuardian>(
    knownGuardians.map((k) => [
      personKey(k.fullName, phoneKey(k.phone)),
      { existingId: k.id, fullName: k.fullName, phone: k.phone, email: null },
    ]),
  );
  const byKey = new Map<string, ImportGroup[]>();
  for (const group of groups)
    for (const k of group.keys) byKey.set(k, [...(byKey.get(k) ?? []), group]);

  const seenStudents = new Map<string, number>();
  const seenNumbers = new Map<string, number>();
  const seats = new Map<string, number>();
  const students: PlannedStudent[] = [];
  const problems: RowProblem[] = [];
  for (const { read, row, name, found } of checks) {
    const wrong = [...found];
    const matches = read.group ? (byKey.get(groupKey(read.group)) ?? []) : [];
    const group = matches[0];
    if (!read.group) {
      // Its empty cell is already in the list.
    } else if (!group)
      wrong.push(m.groupUnknown.replace("{value}", read.group));
    else if (matches.length > 1)
      wrong.push(
        m.groupUnclear
          .replace("{value}", read.group)
          .replace("{options}", matches.map((x) => x.label).join(", ")),
      );
    else if (group.free !== null) {
      const taken = (seats.get(group.id) ?? 0) + 1;
      seats.set(group.id, taken);
      if (taken > group.free)
        wrong.push(
          m.groupFull
            .replace("{group}", group.label)
            .replace("{free}", String(Math.max(group.free, 0))),
        );
    }

    const child =
      read.studentName &&
      read.dateOfBirth &&
      personKey(read.studentName, read.dateOfBirth);
    if (child) {
      const before = seenStudents.get(child);
      if (before !== undefined)
        wrong.push(m.studentTwice.replace("{row}", String(before)));
      else seenStudents.set(child, read.number);
    }
    if (
      (child && here.has(child)) ||
      (read.studentName &&
        read.phone &&
        here.has(personKey(read.studentName, phoneKey(read.phone))))
    )
      wrong.push(m.studentHere);

    if (read.admissionNumber) {
      const number = read.admissionNumber.toLowerCase();
      const first = seenNumbers.get(number);
      if (first !== undefined)
        wrong.push(
          m.admissionNumberTwice
            .replace("{value}", read.admissionNumber)
            .replace("{row}", String(first)),
        );
      else seenNumbers.set(number, read.number);
      if (usedNumbers.has(number))
        wrong.push(
          m.admissionNumberUsed.replace("{value}", read.admissionNumber),
        );
      if ((ownNumber(read.admissionNumber) ?? 0) > OWN_NUMBER_LIMIT)
        wrong.push(
          m.admissionNumberTooHigh.replace("{value}", read.admissionNumber),
        );
    }

    if (wrong.length || !group || !row) {
      problems.push({ number: read.number, name, problems: wrong });
      continue;
    }
    const guardianKey = personKey(row.guardianName, phoneKey(row.phone));
    let guardian = guardians.get(guardianKey);
    if (!guardian) {
      guardian = {
        existingId: null,
        fullName: row.guardianName,
        phone: row.phone,
        email: null,
      };
      guardians.set(guardianKey, guardian);
    }
    guardian.email ??= row.email;
    students.push({ row, group, guardian });
  }
  return { students, problems };
}
