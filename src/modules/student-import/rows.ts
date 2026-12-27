import type { Gender, GuardianRelationship } from "@/lib/db/schema/students";
import { messages } from "@/lib/messages";
import {
  dateOfBirth as dateOfBirthSchema,
  guardianEmail,
  personName,
  phone as phoneSchema,
} from "@/modules/students/validators";
import type { Sheet } from "./spreadsheet";

/**
 * Reads the rows of a student list and says what is wrong with each one (Phase 104, ADR-0104). Pure: no database. What
 * needs the database (does the class exist, is the child already here) is in ./plan.
 */
export const MAX_IMPORT_ROWS = 2_000;
const m = messages.studentImport;

export const IMPORT_COLUMNS = [
  "studentName",
  "dateOfBirth",
  "gender",
  "group",
  "admissionNumber",
  "guardianName",
  "relation",
  "phone",
  "email",
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export const OPTIONAL_COLUMNS: readonly ImportColumn[] = [
  "admissionNumber",
  "email",
];

export type ImportRow = {
  /** The row number in the file. */
  number: number;
  studentName: string;
  dateOfBirth: string;
  gender: Gender;
  /** The class and section, or the batch, as typed. */
  group: string;
  admissionNumber: string | null;
  guardianName: string;
  relation: GuardianRelationship;
  phone: string;
  email: string | null;
};
export type RowProblem = { number: number; name: string; problems: string[] };

/** Letters and digits only, so "Date of Birth*", "date_of_birth" and "DATE OF BIRTH" are one heading. */
const key = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

/** Other headings schools use for the same column. The template's own headings come from `m.columns`. */
const OTHER_HEADINGS: Record<ImportColumn, string> = {
  studentName: "name|student|full name|student full name|विद्यार्थी का नाम|नाम",
  dateOfBirth: "dob|d.o.b.|birth date|birthdate|जन्म तिथि",
  gender: "sex|लिंग",
  group:
    "class|class section|class and section|class/section|class & section|batch|class/batch|कक्षा",
  admissionNumber:
    "admission no|admission no.|adm no|adm. no.|admission number|sr no in register|प्रवेश संख्या",
  guardianName:
    "guardian|parent name|parent|parents name|father name|father's name|अभिभावक का नाम|पिता का नाम",
  relation: "relationship|relation with student|रिश्ता|संबंध",
  phone:
    "phone number|phone no|mobile|mobile no|mobile number|contact|contact number|guardian phone|मोबाइल",
  email: "email id|e-mail|guardian email|mail|ईमेल",
};
const HEADINGS = new Map<string, ImportColumn>(
  IMPORT_COLUMNS.flatMap((column) =>
    [m.columns[column], ...OTHER_HEADINGS[column].split("|")].map(
      (heading) => [key(heading), column] as const,
    ),
  ),
);

const GENDER_WORDS: Record<string, Gender> = Object.fromEntries(
  (
    [
      ["female", "female f girl g लड़की महिला बालिका स्त्री"],
      ["male", "male m boy b लड़का पुरुष बालक"],
      ["other", "other o transgender अन्य"],
    ] as const
  ).flatMap(([value, words]) => words.split(" ").map((w) => [key(w), value])),
);
const RELATION_WORDS: Record<string, GuardianRelationship> = Object.fromEntries(
  (
    [
      ["mother", "mother|mom|mummy|m|माता|माँ|मां"],
      ["father", "father|dad|papa|f|पिता"],
      [
        "grandparent",
        "grandparent|grandfather|grandmother|dada|dadi|nana|nani|दादा|दादी|नाना|नानी",
      ],
      [
        "other_relative",
        "other relative|relative|uncle|aunt|aunty|brother|sister|chacha|chachi|mama|mami|bua|mausi|चाचा|चाची|मामा|मामी|बुआ|मौसी|भाई|बहन",
      ],
      ["legal_guardian", "legal guardian|guardian|अभिभावक"],
    ] as const
  ).flatMap(([value, words]) => words.split("|").map((w) => [key(w), value])),
);

const two = (n: string) => n.padStart(2, "0");
/** `YYYY-MM-DD` from a date cell, "30/06/2014", "30-6-2014", "30.06.2014" or "2014-06-30"; otherwise null. */
export function readDate(text: string, dateBase: number | null): string | null {
  if (dateBase !== null && /^\d{5}(\.\d+)?$/.test(text))
    return new Date((Math.floor(Number(text)) - dateBase) * 86_400_000)
      .toISOString()
      .slice(0, 10);
  // A time after the date ("2014-06-30 00:00:00") says nothing about a birthday.
  const date = text.replace(/[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?Z?$/, "");
  const dayFirst = /^(\d{1,2})[/.\- ](\d{1,2})[/.\- ](\d{4})$/.exec(date);
  if (dayFirst)
    return `${dayFirst[3]}-${two(dayFirst[2]!)}-${two(dayFirst[1]!)}`;
  const yearFirst = /^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})$/.exec(date);
  return yearFirst
    ? `${yearFirst[1]}-${two(yearFirst[2]!)}-${two(yearFirst[3]!)}`
    : null;
}

/** An Indian number has ten digits after 0 or 91. A number that starts with + may be from anywhere. */
function readPhone(text: string): string | null {
  const parsed = phoneSchema.safeParse(text);
  if (!parsed.success) return null;
  if (/^\+(?!\s*91)/.test(text)) return parsed.data;
  const digits = text.replace(/\D/g, "").replace(/^(0091|91(?=\d{10}$)|0)/, "");
  return /^[1-9]\d{9}$/.test(digits) ? digits : null;
}

/** A row with a value missing or unreadable; what could be read is still checked, so one check shows everything. */
export type WrongRow = {
  read: PartlyRead;
  name: string;
  problems: string[];
};
export type PartlyRead = {
  [K in keyof ImportRow]: K extends "number"
    ? ImportRow[K]
    : ImportRow[K] | null;
};

export type ReadRows =
  | { ok: false; problem: string }
  | { ok: true; total: number; rows: ImportRow[]; wrongRows: WrongRow[] };

export function readRows(sheet: Sheet): ReadRows {
  // Many schools have a title above the headings.
  let columns = new Map<ImportColumn, number>();
  const headAt = sheet.rows.slice(0, 10).findIndex((row) => {
    columns = new Map();
    row.cells.forEach((cell, i) => {
      const column = HEADINGS.get(key(cell));
      if (column && !columns.has(column)) columns.set(column, i);
    });
    return columns.has("studentName") && columns.size >= 3;
  });
  if (headAt < 0) return { ok: false, problem: m.noHeadings };
  const missing = IMPORT_COLUMNS.filter(
    (c) => !columns.has(c) && !OPTIONAL_COLUMNS.includes(c),
  );
  if (missing.length)
    return {
      ok: false,
      problem: m.missingColumns.replace(
        "{columns}",
        missing.map((c) => m.columns[c]).join(", "),
      ),
    };
  const body = sheet.rows
    .slice(headAt + 1)
    .filter((row) => [...columns.values()].some((i) => row.cells[i]));
  if (body.length === 0) return { ok: false, problem: m.noRows };
  if (body.length > MAX_IMPORT_ROWS)
    return {
      ok: false,
      problem: m.tooManyRows
        .replace("{count}", body.length.toLocaleString("en-IN"))
        .replace("{max}", MAX_IMPORT_ROWS.toLocaleString("en-IN")),
    };

  const rows: ImportRow[] = [];
  const wrongRows: WrongRow[] = [];
  for (const { number, cells } of body) {
    const wrong: string[] = [];
    const cell = (column: ImportColumn) =>
      cells[columns.get(column) ?? -1] ?? "";
    /** Reads one cell, or notes what is wrong with it and returns null. */
    const need = <T>(
      column: ImportColumn,
      read: (text: string) => T | null,
      problem: string,
    ): T | null => {
      const text = cell(column);
      if (!text) {
        wrong.push(m.problems.empty.replace("{column}", m.columns[column]));
        return null;
      }
      const value = read(text);
      if (value === null) wrong.push(problem.replace("{value}", text));
      return value;
    };
    const name = (text: string) => personName("").safeParse(text).data ?? null;
    const studentName = need("studentName", name, m.problems.name);
    const dateOfBirth = need(
      "dateOfBirth",
      (text) => {
        const date = readDate(text, sheet.dateBase);
        return date && (dateOfBirthSchema.safeParse(date).data ?? null);
      },
      m.problems.dateOfBirth,
    );
    const gender = need(
      "gender",
      (text) => GENDER_WORDS[key(text)] ?? null,
      m.problems.gender,
    );
    const group = need("group", (text) => text, "");
    const guardianName = need("guardianName", name, m.problems.name);
    const relation = need(
      "relation",
      (text) => RELATION_WORDS[key(text)] ?? null,
      m.problems.relation,
    );
    const phone = need("phone", readPhone, m.problems.phone);
    const admissionNumber = cell("admissionNumber") || null;
    if (admissionNumber && admissionNumber.length > 32)
      wrong.push(m.problems.admissionNumberLong);
    const email = guardianEmail.safeParse(cell("email"));
    if (!email.success)
      wrong.push(m.problems.email.replace("{value}", cell("email")));
    const read = {
      number,
      studentName,
      dateOfBirth,
      gender,
      group,
      admissionNumber,
      guardianName,
      relation,
      phone,
      email: email.data ?? null,
    };
    // `wrong` is empty exactly when every needed value was read.
    if (wrong.length === 0) rows.push(read as ImportRow);
    else wrongRows.push({ read, name: cell("studentName"), problems: wrong });
  }
  return { ok: true, total: body.length, rows, wrongRows };
}
