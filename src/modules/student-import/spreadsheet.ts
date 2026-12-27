import { crc32, inflateRawSync } from "node:zlib";

/**
 * Reads the first sheet of an .xlsx file, or a .csv file, into rows of text, and writes a simple .xlsx (Phase 104,
 * ADR-0104). An .xlsx is a ZIP of XML files. Only cell values are read: no formulas are run, no links are followed, no
 * macros exist here. Everything is limited, because a small ZIP can unpack to gigabytes.
 */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 40 * 1024 * 1024;
/** Rows with something in them. More than the import takes, so that it can say how many there are. */
const MAX_ROWS_READ = 10_000;
/** Cells further right than this are not looked at. */
const MAX_COLUMNS = 60;

export type SheetRow = {
  /** The row number people see in Excel, from 1. */
  number: number;
  cells: string[];
};
export type Sheet = {
  rows: SheetRow[];
  /** Days between Excel's day 0 and 1970-01-01. Only an .xlsx keeps dates as numbers; a .csv never does. */
  dateBase: number | null;
};

export type SheetProblem =
  "empty" | "too_big" | "old_excel" | "not_a_sheet" | "encoding";
export class SheetError extends Error {
  constructor(readonly problem: SheetProblem) {
    super(`spreadsheet: ${problem}`);
    this.name = "SheetError";
  }
}

export function readSheet(bytes: Buffer): Sheet {
  if (bytes.length === 0) throw new SheetError("empty");
  if (bytes.length > MAX_IMPORT_FILE_BYTES) throw new SheetError("too_big");
  // The old .xls format, and any workbook with a password, start like this.
  if (bytes.subarray(0, 4).toString("hex") === "d0cf11e0")
    throw new SheetError("old_excel");
  const sheet =
    bytes.subarray(0, 4).toString("latin1") === "PK\u0003\u0004"
      ? readXlsx(bytes)
      : { rows: readCsv(decodeText(bytes)), dateBase: null };
  if (sheet.rows.length === 0) throw new SheetError("empty");
  return sheet;
}

// ---------------------------------------------------------------- .csv

function decodeText(bytes: Buffer): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  if (!utf16 && bytes.includes(0)) throw new SheetError("not_a_sheet");
  try {
    return new TextDecoder(utf16 ? "utf-16le" : "utf-8", {
      fatal: true,
    }).decode(bytes);
  } catch {
    throw new SheetError("encoding");
  }
}

function readCsv(text: string): SheetRow[] {
  const firstLine = text.slice(0, 5000).split(/\r|\n/, 1)[0]!;
  // Excel writes ; in some countries, and tabs in "Unicode text".
  const separator = [",", ";", "\t"].reduce((best, s) =>
    firstLine.split(s).length > firstLine.split(best).length ? s : best,
  );
  const rows: SheetRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let number = 1;
  const endCell = () => {
    if (cells.length < MAX_COLUMNS) cells.push(clean(cell));
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (cells.some(Boolean) && rows.length < MAX_ROWS_READ)
      rows.push({ number, cells });
    cells = [];
    number++;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === separator) endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += ch;
  }
  if (cell || cells.length) endRow();
  return rows;
}

/** One line, single spaces, one way of writing each letter (Hindi vowel signs can be typed in two ways). */
const clean = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\s\u200B\uFEFF]+/g, " ")
    .trim();

// ---------------------------------------------------------------- .xlsx

function unzip(zip: Buffer): (name: string) => string | null {
  // The list of files is at the end, after which only a comment of up to 65535 bytes can come.
  const end = zip.lastIndexOf(Buffer.from("504b0506", "hex"));
  if (end < 0 || end + 22 > zip.length) throw new SheetError("not_a_sheet");
  const files = new Map<string, { method: number; size: number; at: number }>();
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50)
      throw new SheetError("not_a_sheet");
    const nameLength = zip.readUInt16LE(at + 28);
    files.set(zip.toString("utf8", at + 46, at + 46 + nameLength), {
      method: zip.readUInt16LE(at + 10),
      size: zip.readUInt32LE(at + 20),
      at: zip.readUInt32LE(at + 42),
    });
    at +=
      46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  let left = MAX_UNPACKED_BYTES;
  return (name) => {
    const file = files.get(name);
    if (!file) return null;
    if (file.at + 30 > zip.length) throw new SheetError("not_a_sheet");
    const start =
      file.at +
      30 +
      zip.readUInt16LE(file.at + 26) +
      zip.readUInt16LE(file.at + 28);
    const packed = zip.subarray(start, start + file.size);
    if (file.method !== 0 && file.method !== 8)
      throw new SheetError("not_a_sheet");
    let content: Buffer;
    try {
      content =
        file.method === 0
          ? packed
          : inflateRawSync(packed, { maxOutputLength: Math.max(left, 1) });
    } catch (error) {
      throw new SheetError(
        (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE"
          ? "too_big"
          : "not_a_sheet",
      );
    }
    left -= content.length;
    return content.toString("utf8");
  };
}

type Tag = {
  name: string;
  close: boolean;
  empty: boolean;
  attributes: string;
  /** The text between this tag and the next one. */
  text: string;
};
/** The tags of an XML file in order. Each character is looked at once, so a strange file cannot make this slow. */
function* tags(xml: string): Generator<Tag> {
  for (const m of xml.matchAll(/<([^<>]*)>([^<]*)/g)) {
    const inner = m[1]!;
    const close = inner.startsWith("/");
    const empty = inner.endsWith("/");
    const body = inner.slice(close ? 1 : 0, empty ? -1 : undefined);
    const space = body.search(/\s/);
    const full = space < 0 ? body : body.slice(0, space);
    yield {
      name: full.slice(full.indexOf(":") + 1),
      close,
      empty,
      attributes: space < 0 ? "" : body.slice(space),
      text: m[2]!,
    };
  }
}
const attribute = (tag: Tag, name: string): string | null => {
  const at = tag.attributes.search(new RegExp(`\\s${name}\\s*=\\s*["']`));
  if (at < 0) return null;
  const rest = tag.attributes.slice(at);
  const quote = rest.search(/["']/);
  const end = rest.indexOf(rest[quote]!, quote + 1);
  return unescapeXml(rest.slice(quote + 1, end < 0 ? undefined : end));
};
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};
const unescapeXml = (text: string) =>
  text
    .replace(
      /&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|\w{2,4});/g,
      (all, code: string) => {
        if (code[0] !== "#") return ENTITIES[code] ?? all;
        const point =
          code[1] === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return point > 0 && point <= 0x10ffff
          ? String.fromCodePoint(point)
          : "";
      },
    )
    .replace(/_x([0-9A-F]{4})_/g, (_all, hex: string) =>
      String.fromCharCode(parseInt(hex, 16)),
    );

/** 0 for "A7", 26 for "AA1". */
function columnOf(reference: string): number {
  let column = 0;
  for (const ch of reference) {
    const n = ch.charCodeAt(0) - 64;
    if (n < 1 || n > 26) break;
    column = column * 26 + n;
  }
  return column - 1;
}

function readXlsx(bytes: Buffer): Sheet {
  const read = unzip(bytes);
  const workbook = read("xl/workbook.xml");
  if (!workbook) throw new SheetError("not_a_sheet");
  let sheetId: string | null = null;
  let dateBase = 25_569;
  for (const tag of tags(workbook)) {
    if (tag.close) continue;
    if (
      tag.name === "workbookPr" &&
      /^(1|true)$/.test(attribute(tag, "date1904") ?? "")
    )
      dateBase = 24_107;
    if (
      tag.name === "sheet" &&
      !sheetId &&
      (attribute(tag, "state") ?? "visible") === "visible"
    )
      sheetId = attribute(tag, "[a-zA-Z0-9]+:id");
  }
  let path: string | null = null;
  for (const tag of tags(read("xl/_rels/workbook.xml.rels") ?? ""))
    if (tag.name === "Relationship" && attribute(tag, "Id") === sheetId)
      path = attribute(tag, "Target");
  if (!sheetId || !path) throw new SheetError("not_a_sheet");
  const xml = read(path.startsWith("/") ? path.slice(1) : `xl/${path}`);
  if (xml === null) throw new SheetError("not_a_sheet");
  return {
    rows: readCells(xml, readSharedStrings(read("xl/sharedStrings.xml") ?? "")),
    dateBase,
  };
}

function readSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let text = "";
  let phonetic = false;
  for (const tag of tags(xml)) {
    if (tag.name === "si") {
      if (tag.close || tag.empty) strings.push(text);
      text = "";
    } else if (tag.name === "rPh") phonetic = !tag.close && !tag.empty;
    else if (tag.name === "t" && !tag.close && !phonetic) text += tag.text;
  }
  return strings;
}

function readCells(xml: string, shared: string[]): SheetRow[] {
  const rows: SheetRow[] = [];
  let number = 0;
  let cells: string[] = [];
  let column = -1;
  let type = "n";
  let value = "";
  const endCell = () => {
    if (column < 0 || column >= MAX_COLUMNS) return;
    const raw =
      type === "s"
        ? value && (shared[Number(value)] ?? "")
        : type === "n" && value !== ""
          ? // 9.87654321E9 is how some programs write a phone number.
            String(Number(value))
          : value;
    while (cells.length < column) cells.push("");
    cells[column] = clean(unescapeXml(raw));
  };
  for (const tag of tags(xml)) {
    if (tag.name === "row") {
      if (!tag.close) {
        number = Number(attribute(tag, "r") ?? number + 1);
        cells = [];
        column = -1;
      }
      if ((tag.close || tag.empty) && cells.some(Boolean)) {
        rows.push({ number, cells });
        if (rows.length >= MAX_ROWS_READ) break;
      }
    } else if (tag.name === "c") {
      if (!tag.close) {
        const reference = attribute(tag, "r");
        column = reference ? columnOf(reference) : column + 1;
        type = attribute(tag, "t") ?? "n";
        value = "";
      }
      if (tag.close || tag.empty) endCell();
    } else if ((tag.name === "v" || tag.name === "t") && !tag.close)
      value += tag.text;
  }
  return rows;
}

// ---------------------------------------------------------------- writing

const escapeXml = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export type SheetToWrite = {
  name: string;
  /** Widths in characters. */
  columns: number[];
  /** The first row is bold. Every cell is text, so Excel does not turn a phone number into 9.87E+09. */
  rows: string[][];
};

/** A small .xlsx, every cell as text, also the empty ones below the last row that people will type in. */
export function writeXlsx(sheets: SheetToWrite[]): Buffer {
  const ns = "http://schemas.openxmlformats.org";
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const each = (make: (sheet: SheetToWrite, n: number) => string) =>
    sheets.map((sheet, i) => make(sheet, i + 1)).join("");
  const letter = (i: number) => String.fromCharCode(65 + i);
  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${each((_s, n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`,
    ],
    [
      "_rels/.rels",
      `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets>${each((s, n) => `<sheet name="${escapeXml(s.name)}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<Relationships xmlns="${ns}/package/2006/relationships">${each((_s, n) => `<Relationship Id="rId${n}" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="${ns}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      // Style 0 is the default, 1 is text (number format 49), 2 is bold text.
      "xl/styles.xml",
      `<styleSheet xmlns="${ns}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ],
    ...sheets.map((sheet, i): [string, string] => [
      `xl/worksheets/sheet${i + 1}.xml`,
      `<worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${sheet.columns.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" style="1" customWidth="1"/>`).join("")}</cols><sheetData>${sheet.rows
        .map(
          (row, r) =>
            `<row r="${r + 1}">${row
              .map((text, c) =>
                text
                  ? `<c r="${letter(c)}${r + 1}" s="${r ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`
                  : "",
              )
              .join("")}</row>`,
        )
        .join("")}</sheetData></worksheet>`,
    ]),
  ];
  return zipOf(files.map(([name, xml]) => [name, Buffer.from(head + xml)]));
}

/** A ZIP without compression. */
function zipOf(files: [string, Buffer][]): Buffer {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, content] of files) {
    const nameBytes = Buffer.from(name);
    // Version, flags, method 0, time, date (1 January 1980), CRC, two sizes, name length, no extra field.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x21, 8);
    common.writeUInt32LE(crc32(content), 10);
    common.writeUInt32LE(content.length, 14);
    common.writeUInt32LE(content.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);
    parts.push(Buffer.from("504b0304", "hex"), common, nameBytes, content);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(at, 10);
    list.push(Buffer.from("504b01021400", "hex"), common, rest, nameBytes);
    at += 30 + nameBytes.length + content.length;
  }
  const directory = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write("504b0506", "hex");
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, directory, end]);
}
