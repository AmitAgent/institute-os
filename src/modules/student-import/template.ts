import { toCsv } from "@/lib/csv";
import { messages } from "@/lib/messages";
import { IMPORT_COLUMNS } from "./rows";
import { writeXlsx } from "./spreadsheet";

const m = messages.studentImport;
const headings = IMPORT_COLUMNS.map((c) => m.columns[c]);

/**
 * The empty list to fill in (Phase 104). The examples and the names of the classes are on sheets of their own, so nobody
 * imports an example child. A .csv has one sheet only: the headings.
 */
export function templateXlsx(groupLabels: string[]): Buffer {
  return writeXlsx([
    {
      name: m.template.studentsSheet,
      columns: [28, 16, 10, 24, 20, 28, 18, 18, 30],
      rows: [headings],
    },
    {
      name: m.template.helpSheet,
      columns: [24, 70, 28],
      rows: [
        [m.template.column, m.template.howTo, m.template.example],
        ...IMPORT_COLUMNS.map((c) => [
          m.columns[c],
          m.template.help[c],
          c === "group" ? (groupLabels[0] ?? "") : m.template.examples[c],
        ]),
      ],
    },
    {
      name: m.template.groupsSheet,
      columns: [40],
      rows: [[m.template.groupsHeading], ...groupLabels.map((l) => [l])],
    },
  ]);
}
/** The mark at the start tells Excel that the file is UTF-8, so Hindi names survive. */
export const templateCsv = () => `\uFEFF${toCsv(headings, [])}`;
