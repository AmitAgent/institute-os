// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { groupSummary, subjectStats } from "@/modules/examinations/analysis";
import { renderReportCardPdf } from "@/modules/examinations/report-card-pdf";
import {
  cardFileName,
  cardParam,
  parseCardParam,
  reportCardDocument,
  type CardInput,
} from "@/modules/examinations/report-cards";

const paper = (id: string, subject: string, max = "50") => ({
  paperId: `p-${id}`,
  subjectId: `s-${subject}`,
  subjectName: subject,
  maxMarks: max,
  passMarks: null,
});
const bands = [
  { minPercent: "0", grade: "E" },
  { minPercent: "60", grade: "B" },
  { minPercent: "80", grade: "A" },
];
const base: CardInput = {
  institute: {
    name: "डेमो विद्यालय",
    details: ["Demo Road, Jaipur"],
    timeZone: "Asia/Kolkata",
    logoPath: null,
  },
  title: "Term 1",
  studentName: "आरव शर्मा",
  admissionNumber: "A-12",
  groupLabel: "Class 5 A",
  programLabel: "North · School",
  exams: [
    {
      name: "Unit test 1",
      papers: [paper("1m", "Maths"), paper("1s", "Science")],
      result: {
        subjects: [
          {
            paperId: "p-1m",
            absent: false,
            marks: "45.00",
            grade: "A",
            passed: true,
          },
          {
            paperId: "p-1s",
            absent: false,
            marks: "35.00",
            grade: "B",
            passed: true,
          },
        ],
        complete: true,
        totalObtained: "80.00",
        totalMax: "100.00",
        percent: "80.00",
        grade: "A",
        passed: true,
      },
    },
    {
      name: "Unit test 2",
      papers: [paper("2m", "Maths"), paper("2h", "Hindi")],
      result: {
        subjects: [
          {
            paperId: "p-2m",
            absent: true,
            marks: null,
            grade: "AB",
            passed: false,
          },
          {
            paperId: "p-2h",
            absent: false,
            marks: "40.5",
            grade: "A",
            passed: true,
          },
        ],
        complete: true,
        totalObtained: "40.50",
        totalMax: "100.00",
        percent: "40.50",
        grade: "E",
        passed: false,
      },
    },
  ],
  bands,
  attendance: { attended: 45, counted: 50 },
  remark: { enabled: true, text: "Works hard." },
  printedAt: new Date("2026-12-17T06:00:00Z"),
};

describe("report card document (Phase 41)", () => {
  it("prints subjects × examinations from published results, with absent as AB and term totals", () => {
    const doc = reportCardDocument(base);
    expect(doc.head).toEqual(["Subject", "Unit test 1", "Unit test 2"]);
    expect(doc.rows).toEqual([
      ["Maths", "45 / 50", "AB"],
      ["Science", "35 / 50", ""],
      ["Hindi", "", "40.5 / 50"],
    ]);
    expect(doc.totals).toEqual([
      ["Total", "120.5 / 200"],
      ["Percentage", "60.25%"],
      ["Grade", "B"],
    ]);
    expect(doc.attendance).toBe("Attendance: 45 of 50 days (90%)");
    expect(doc.remark).toEqual({
      label: "Teacher's remark",
      text: "Works hard.",
    });
    expect(doc.fields[0]).toEqual(["Student", "आरव शर्मा (A-12)"]);
  });

  it("a missing mark prints a dash, never zero, and there is no total", () => {
    const doc = reportCardDocument({
      ...base,
      exams: [
        {
          ...base.exams[0]!,
          result: {
            ...base.exams[0]!.result,
            subjects: [base.exams[0]!.result.subjects[0]!],
            complete: false,
            totalObtained: null,
            totalMax: null,
            percent: null,
            grade: null,
            passed: null,
          },
        },
      ],
      attendance: null,
      remark: { enabled: false, text: null },
    });
    expect(doc.rows).toEqual([
      ["Maths", "45 / 50"],
      ["Science", "—"],
    ]);
    expect(doc.totals).toEqual([["Total", "Not complete: a mark is missing"]]);
    expect(doc.attendance).toBeNull();
    expect(doc.remark).toBeNull();
    expect(JSON.stringify(doc)).not.toMatch(/"0 \/ 50"/);
  });

  it("renders a PDF with Hindi names (Devanagari font embedded)", async () => {
    const bytes = await renderReportCardPdf(
      reportCardDocument(base),
      new Date("2026-12-17T06:00:00Z"),
    );
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.toString("latin1")).toMatch(/NotoSansDevanagari/);
  });

  it("card links and file names are safe", () => {
    const id = "6f1c1c63-2a43-4f43-9d61-7e2b1ee0a001";
    expect(parseCardParam(cardParam({ templateId: id }))).toEqual({
      templateId: id,
    });
    expect(parseCardParam(`e:${id}`)).toEqual({ examinationId: id });
    expect(parseCardParam("x:1")).toBeNull();
    expect(parseCardParam("e:../../etc")).toBeNull();
    expect(cardFileName('आरव/"शर्मा"', "Term: 1")).toBe(
      "आरव__शर्मा_ - Term_ 1.pdf",
    );
  });

  it("is server-only: never re-exported by the examinations index or imported by client code", () => {
    const index = readFileSync("src/modules/examinations/index.ts", "utf8");
    expect(index).not.toMatch(/report-card/);
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? files(full) : [full];
      });
    const clientImporters = files("src")
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return (
          text.includes('"use client"') && /report-card(s|-pdf)"/.test(text)
        );
      });
    expect(clientImporters).toEqual([]);
  });
});

describe("analysis figures (Phase 41)", () => {
  it("average, highest, lowest and pass % leave out absent and missing marks", () => {
    expect(
      subjectStats("50", [
        { absent: false, marks: "45.00", passed: true },
        { absent: false, marks: "10.00", passed: false },
        { absent: true, marks: null, passed: false },
        { absent: false, marks: null, passed: null },
        null,
      ]),
    ).toEqual({
      marked: 2,
      absent: 1,
      missing: 2,
      averagePercent: "55",
      highest: "45",
      lowest: "10",
      passPercent: "50",
    });
    expect(subjectStats("50", [null])).toMatchObject({
      marked: 0,
      averagePercent: null,
      passPercent: null,
    });
  });

  it("group summary counts complete students only", () => {
    expect(
      groupSummary([
        { complete: true, percent: "80.00", passed: true },
        { complete: true, percent: "40.00", passed: false },
        { complete: false, percent: null, passed: null },
      ]),
    ).toEqual({ complete: 2, averagePercent: "60", passPercent: "50" });
  });
});
