import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/messages";
import { groupKey } from "@/modules/student-import/groups";
import { ownNumber } from "@/modules/student-import/plan";
import { readDate, readRows } from "@/modules/student-import/rows";
import {
  MAX_IMPORT_FILE_BYTES,
  readSheet,
  SheetError,
  writeXlsx,
} from "@/modules/student-import/spreadsheet";
import { templateCsv, templateXlsx } from "@/modules/student-import/template";

/** Phase 104 (ADR-0104): reading a student list, before any database. */
const m = messages.studentImport;
const HEAD =
  "Student name,Date of birth,Gender,Class and section or batch,Admission number,Guardian name,Relation,Phone,Email";
const GOOD =
  "Asha Verma,30/06/2014,Female,Class 5 A,,Sunita Verma,Mother,9876543210,";
const csv = (...lines: string[]) =>
  readSheet(Buffer.from([HEAD, ...lines].join("\r\n")));
const read = (...lines: string[]) => {
  const result = readRows(csv(...lines));
  if (!result.ok) throw new Error(result.problem);
  return result;
};
const problemOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (error instanceof SheetError) return error.problem;
    throw error;
  }
  return null;
};

/** An .xlsx made of the given parts, the way Excel makes them: compressed. */
function zip(files: Record<string, string>, method = 8): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = method ? deflateRawSync(Buffer.from(text)) : Buffer.from(text);
    const local = Buffer.alloc(30);
    local.write("504b0304", "hex");
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.write("504b0102", "hex");
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data);
    list.push(central, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("504b0506", "hex");
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}
const excel = (sheet: string, shared = "", workbookPr = "") => ({
  "xl/workbook.xml": `<workbook>${workbookPr}<sheets><sheet name="Old" sheetId="1" state="hidden" r:id="rId1"/><sheet name="List" sheetId="2" r:id="rId2"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels":
    '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Target="/xl/worksheets/sheet2.xml" Id="rId2"/></Relationships>',
  "xl/worksheets/sheet1.xml":
    "<worksheet><sheetData><row><c><v>1</v></c></row></sheetData></worksheet>",
  "xl/worksheets/sheet2.xml": `<worksheet><sheetData>${sheet}</sheetData></worksheet>`,
  "xl/sharedStrings.xml": `<sst>${shared}</sst>`,
});

describe("reading an .xlsx", () => {
  it("reads the first visible sheet: shared, inline and formula text, numbers, gaps and Excel's row numbers", () => {
    const sheet = readSheet(
      zip(
        excel(
          `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>In &amp; line</t></is></c></row>
           <row r="2"/><row r="3"><c r="A3" t="s"/></row>
           <row r="7" spans="1:3"><c r="A7" t="str"><f>A1&amp;"x"</f><v>made</v></c><c r="B7" s="4"><v>9.87654321E9</v></c><c r="AA7"><v>41820</v></c></row>`,
          `<si><r><t>आशा </t></r><r><rPr><b/></rPr><t xml:space="preserve"> Verma</t></r><rPh sb="0" eb="1"><t>no</t></rPh></si>`,
        ),
      ),
    );
    expect(sheet.dateBase).toBe(25_569);
    expect(sheet.rows.map((r) => r.number)).toEqual([1, 7]);
    expect(sheet.rows[0]!.cells).toEqual(["आशा Verma", "", "In & line"]);
    expect(sheet.rows[1]!.cells.slice(0, 2)).toEqual(["made", "9876543210"]);
    expect(sheet.rows[1]!.cells[26]).toBe("41820");
  });

  it("reads tags with a prefix, as some other programs write them", () => {
    const files = excel("");
    files["xl/worksheets/sheet2.xml"] =
      '<x:worksheet><x:sheetData><x:row r="1"><x:c r="A1"><x:v>5</x:v></x:c></x:row></x:sheetData></x:worksheet>';
    expect(readSheet(zip(files)).rows).toEqual([{ number: 1, cells: ["5"] }]);
  });

  it("knows a Mac workbook that counts from 1904", () => {
    const sheet = readSheet(
      zip(
        excel("<row><c><v>1</v></c></row>", "", '<workbookPr date1904="1"/>'),
      ),
    );
    expect(readDate("40358", sheet.dateBase)).toBe("2014-06-30");
  });

  it("refuses what is not a list, in words", () => {
    expect(problemOf(() => readSheet(Buffer.alloc(0)))).toBe("empty");
    expect(
      problemOf(() => readSheet(Buffer.alloc(MAX_IMPORT_FILE_BYTES + 1))),
    ).toBe("too_big");
    expect(
      problemOf(() => readSheet(Buffer.from("d0cf11e0a1b11ae1", "hex"))),
    ).toBe("old_excel");
    expect(problemOf(() => readSheet(zip({ "word/document.xml": "" })))).toBe(
      "not_a_sheet",
    );
    expect(problemOf(() => readSheet(Buffer.from("PK\u0003\u0004junk")))).toBe(
      "not_a_sheet",
    );
    expect(problemOf(() => readSheet(zip(excel(""))))).toBe("empty");
    // A picture, and Hindi saved in an old Windows code page.
    expect(
      problemOf(() => readSheet(Buffer.from("89504e470d0a1a0a00", "hex"))),
    ).toBe("not_a_sheet");
    expect(problemOf(() => readSheet(Buffer.from("e0a4,41", "latin1")))).toBe(
      null,
    );
    expect(problemOf(() => readSheet(Buffer.from([0x41, 0xe9, 0x2c])))).toBe(
      "encoding",
    );
  });

  it("stops unpacking a file that grows far too big", () => {
    const bomb = zip(excel(" ".repeat(45 * 1024 * 1024)));
    expect(bomb.length).toBeLessThan(200_000);
    expect(problemOf(() => readSheet(bomb))).toBe("too_big");
  });

  it("is quick with broken tags", () => {
    const started = Date.now();
    const broken = zip(excel("<".repeat(300_000) + "<row".repeat(300_000)));
    expect(problemOf(() => readSheet(broken))).toBe("empty");
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe("reading a .csv", () => {
  it("reads quotes, line breaks in a cell, other separators and Excel's mark", () => {
    const rows = (text: string) =>
      readSheet(Buffer.from(text)).rows.map((r) => r.cells);
    expect(rows('\uFEFFa,"b, ""c""\nd"\r\n\r\n1,2')).toEqual([
      ["a", 'b, "c" d'],
      ["1", "2"],
    ]);
    expect(rows("a;b\n1,5;2")).toEqual([
      ["a", "b"],
      ["1,5", "2"],
    ]);
    const unicodeText = Buffer.from("\uFEFFनाम\tb\r\n", "utf16le");
    expect(readSheet(unicodeText).rows[0]!.cells).toEqual(["नाम", "b"]);
  });
});

describe("the rows", () => {
  it("reads a good row, in the ways people write it", () => {
    const { rows, wrongRows } = read(
      GOOD,
      "  Ravi   Kumar ,5-4-2015,m,NEET Morning,17,Anil Kumar,FATHER,+91 98765-43210,Anil@Example.com",
      "आशा शर्मा,2014-06-30,लड़की,५ अ,,सुनीता शर्मा,माता,098765 43210,",
    );
    expect(wrongRows).toEqual([]);
    expect(rows[0]).toEqual({
      number: 2,
      studentName: "Asha Verma",
      dateOfBirth: "2014-06-30",
      gender: "female",
      group: "Class 5 A",
      admissionNumber: null,
      guardianName: "Sunita Verma",
      relation: "mother",
      phone: "9876543210",
      email: null,
    });
    expect(rows[1]).toMatchObject({
      studentName: "Ravi Kumar",
      dateOfBirth: "2015-04-05",
      gender: "male",
      admissionNumber: "17",
      relation: "father",
      phone: "9876543210",
      email: "anil@example.com",
    });
    expect(rows[2]).toMatchObject({
      gender: "female",
      relation: "mother",
      phone: "9876543210",
    });
  });

  it("names everything that is wrong with a row, with the row number of the file", () => {
    const { rows, wrongRows, total } = read(
      GOOD,
      "",
      ",,,,,,,,",
      ",31/02/2014,x,,,,boss,12345,a@b",
      "Asha,04/25/2015,f,5A,,Sunita,mother,9.87654E+09,",
      `Asha,30/06/2014,f,5A,${"9".repeat(33)},Sunita,mother,0000000000,`,
    );
    expect(total).toBe(4);
    expect(rows).toHaveLength(1);
    const p = m.problems;
    expect(wrongRows.map((x) => x.read.number)).toEqual([5, 6, 7]);
    expect(wrongRows[0]!.problems).toEqual([
      p.empty.replace("{column}", "Student name"),
      p.dateOfBirth.replace("{value}", "31/02/2014"),
      p.gender.replace("{value}", "x"),
      p.empty.replace("{column}", "Class and section or batch"),
      p.empty.replace("{column}", "Guardian name"),
      p.relation.replace("{value}", "boss"),
      p.phone.replace("{value}", "12345"),
      p.email.replace("{value}", "a@b"),
    ]);
    expect(wrongRows[1]!.problems).toEqual([
      p.dateOfBirth.replace("{value}", "04/25/2015"),
      p.phone.replace("{value}", "9.87654E+09"),
    ]);
    expect(wrongRows[2]!.problems).toEqual([
      p.phone.replace("{value}", "0000000000"),
      p.admissionNumberLong,
    ]);
  });

  it("finds the headings below a title and in another order, and says which are missing", () => {
    const list = (text: string) => readRows(readSheet(Buffer.from(text)));
    const own = list(
      "My School,,\nMobile No.,NAME,D.O.B.,Father's Name,Relation,Sex,Class & Section\n9876543210,Asha,30/06/2014,Anil,Father,F,5-A",
    );
    expect(own).toMatchObject({
      ok: true,
      rows: [{ number: 3, studentName: "Asha", group: "5-A" }],
    });
    expect(list("Student name,Phone,Class\nA,1,2")).toEqual({
      ok: false,
      problem: m.missingColumns.replace(
        "{columns}",
        "Date of birth, Gender, Guardian name, Relation",
      ),
    });
    expect(list("a,b\n1,2")).toEqual({ ok: false, problem: m.noHeadings });
    expect(readRows(csv())).toEqual({ ok: false, problem: m.noRows });
  });

  it("takes 2,000 rows and not one more", () => {
    expect(read(...Array(2_000).fill(GOOD)).rows).toHaveLength(2_000);
    expect(readRows(csv(...Array(2_001).fill(GOOD)))).toEqual({
      ok: false,
      problem: m.tooManyRows
        .replace("{count}", "2,001")
        .replace("{max}", "2,000"),
    });
  });

  it("reads a number as a date only in an Excel file", () => {
    expect(readDate("41820", 25_569)).toBe("2014-06-30");
    expect(readDate("41820.5", 25_569)).toBe("2014-06-30");
    expect(readDate("41820", null)).toBeNull();
    expect(readDate("2014-06-30 00:00:00", null)).toBe("2014-06-30");
    expect(readDate("30/06/14", null)).toBeNull();
  });
});

describe("names of classes and numbers", () => {
  it("sees one name in the ways people write a class", () => {
    const same = ["Class 5 A", "5-A", "5a", "CLASS 5, Section A", "कक्षा 5 A"];
    expect(new Set(same.map(groupKey)).size).toBe(1);
    expect(groupKey("Class 5 B")).not.toBe(groupKey("Class 5 A"));
    // Vowel signs belong to the word.
    expect(groupKey("की")).not.toBe(groupKey("का"));
  });

  it("knows the institute's own ADM numbers", () => {
    expect(ownNumber("ADM-00042")).toBe(42);
    expect(ownNumber("adm-00042")).toBe(42);
    expect(ownNumber("2024/17")).toBeNull();
    expect(ownNumber(null)).toBeNull();
  });
});

describe("the list to download", () => {
  it("has headings that the import knows, on a first sheet without examples", () => {
    const sheet = readSheet(templateXlsx(["Class 5 A"]));
    expect(sheet.rows).toEqual([
      { number: 1, cells: Object.values(m.columns) },
    ]);
    expect(readRows(sheet)).toEqual({ ok: false, problem: m.noRows });
    expect(readRows(readSheet(Buffer.from(templateCsv())))).toEqual({
      ok: false,
      problem: m.noRows,
    });
  });

  it("can be filled in and read back", () => {
    const file = writeXlsx([
      {
        name: "S",
        columns: [9],
        rows: [HEAD.split(","), GOOD.replace("Asha", '<A&"b">').split(",")],
      },
    ]);
    expect(readRows(readSheet(file))).toMatchObject({
      ok: true,
      rows: [{ studentName: '<A&"b"> Verma', phone: "9876543210" }],
    });
  });
});
