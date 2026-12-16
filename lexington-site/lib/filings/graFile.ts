import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

import { GRA_FILES, type GraCell, type GraFill } from "./shared";

// GRA's own Excel schedules, filled in (11 Dec 2026, Niko: "download all the sample files ... then build that into the
// app"). The Taxpayers' Portal's PAYE and withholding tax returns take GRA's .xlsx as an attachment; the files here are
// the ones the portal hands out (public/todo/gra), with the rows written into the cells GRA's lists and formulas expect.
// Nothing else changes: GRA's version mark, formulas, lists, locks and layout stay as GRA made them. The formula cells get
// the values GRA's formulas give (lib/filings/shared.ts works them out), so a program reading the file sees the sums
// without Excel; Excel works them out again when the file is opened. Runs in the browser (the figures are already there).

const XML_BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
const esc = (s: string) => s.replace(XML_BAD, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colNumber = (col: string) => [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const REF_RE = /^([A-Z]{1,3})(\d{1,7})$/;
/** A number as Excel stores it. */
const num = (n: number) => (Number.isFinite(n) ? String(n) : "0");

/** The workbook's shared strings: the texts the cells point to by number. New texts are added at the end. */
class SharedStrings {
  private xml: string;
  private count: number;
  private unique: number;
  private added: string[] = [];
  private index = new Map<string, number>();
  constructor(xml: string) {
    this.xml = xml;
    this.unique = (xml.match(/<si>|<si\s/g) ?? []).length;
    this.count = Number(/<sst[^>]*\scount="(\d+)"/.exec(xml)?.[1] ?? this.unique);
  }
  /** The number of a text, added once. */
  ref(text: string): number {
    this.count += 1;
    const known = this.index.get(text);
    if (known !== undefined) return known;
    const n = this.unique + this.added.length;
    this.added.push(text);
    this.index.set(text, n);
    return n;
  }
  toXml(): string {
    if (!this.added.length) return this.xml;
    const unique = this.unique + this.added.length;
    const items = this.added.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join("");
    return this.xml
      .replace(/<sst([^>]*?)\scount="\d+"/, `<sst$1 count="${this.count}"`)
      .replace(/<sst([^>]*?)\suniqueCount="\d+"/, `<sst$1 uniqueCount="${unique}"`)
      .replace(/<\/sst>\s*$/, `${items}</sst>`);
  }
}

/** One cell's XML with a new value; a formula cell keeps its formula and gets the value. */
function cellXml(ref: string, old: string | null, value: GraCell, strings: SharedStrings): string {
  const style = old ? (/\ss="(\d+)"/.exec(old)?.[1] ?? null) : null;
  const s = style !== null ? ` s="${style}"` : "";
  const formula = old ? (/<f[\s>][\s\S]*?<\/f>|<f\s[^>]*\/>/.exec(old)?.[0] ?? null) : null;
  if (formula) return typeof value === "number" ? `<c r="${ref}"${s}>${formula}<v>${num(value)}</v></c>` : `<c r="${ref}"${s} t="str">${formula}<v>${esc(value)}</v></c>`;
  if (typeof value === "number") return `<c r="${ref}"${s}><v>${num(value)}</v></c>`;
  return `<c r="${ref}"${s} t="s"><v>${strings.ref(value)}</v></c>`;
}

/** A row's XML with these cells set (in column order; cells not there yet are added). */
function rowWith(rowXml: string, row: number, cells: Array<[string, GraCell]>, strings: SharedStrings): string {
  let xml = rowXml.endsWith("/>") ? `${rowXml.slice(0, -2)}></row>` : rowXml;
  for (const [col, value] of cells) {
    const ref = `${col}${row}`;
    const at = new RegExp(`<c r="${ref}"(?=[\\s>/])[^>]*?(?:/>|>[\\s\\S]*?</c>)`).exec(xml);
    if (at) {
      xml = xml.slice(0, at.index) + cellXml(ref, at[0], value, strings) + xml.slice(at.index + at[0].length);
      continue;
    }
    // Not there: before the first cell further right, else at the end.
    const want = colNumber(col);
    const cellRe = /<c r="([A-Z]+)\d+"/g;
    let insertAt = xml.lastIndexOf("</row>");
    for (let m = cellRe.exec(xml); m; m = cellRe.exec(xml)) {
      if (colNumber(m[1]) > want) {
        insertAt = m.index;
        break;
      }
    }
    xml = xml.slice(0, insertAt) + cellXml(ref, null, value, strings) + xml.slice(insertAt);
  }
  return xml;
}

/** The sheet's XML with the cells set, by row. */
function sheetWith(sheet: string, cells: Map<number, Array<[string, GraCell]>>, strings: SharedStrings): string {
  let xml = sheet;
  for (const [row, set] of [...cells.entries()].sort((a, b) => a[0] - b[0])) {
    const at = new RegExp(`<row r="${row}"(?=[\\s>/])[^>]*?(?:/>|>[\\s\\S]*?</row>)`).exec(xml);
    if (!at) throw new Error(`GRA's template has no row ${row}.`);
    xml = xml.slice(0, at.index) + rowWith(at[0], row, set, strings) + xml.slice(at.index + at[0].length);
  }
  return xml;
}

/**
 * GRA's template (the file's bytes) with the fill's heading boxes and rows written in. Throws when the template isn't
 * the one the app was made for (its version mark is missing), or the rows don't fit.
 */
export function fillGraTemplate(template: Uint8Array, fill: GraFill): Uint8Array {
  const spec = GRA_FILES[fill.form];
  const files = unzipSync(template);
  const sheetFile = files[spec.sheet];
  const sstFile = files["xl/sharedStrings.xml"];
  const book = files["xl/workbook.xml"];
  if (!sheetFile || !sstFile || !book) throw new Error("That isn't GRA's schedule.");
  const strings = new SharedStrings(strFromU8(sstFile));
  const sheet = strFromU8(sheetFile);
  // GRA's version mark: the template must be the one these columns were made for.
  const markIndex = new RegExp(`<c r="${spec.mark.cell}"[^>]*t="s"[^>]*><v>(\\d+)</v>`).exec(sheet)?.[1];
  const sst = strFromU8(sstFile);
  const marks = [...sst.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(""));
  if (markIndex === undefined || marks[Number(markIndex)] !== spec.mark.text) throw new Error("GRA's template has changed: the app's file needs updating.");
  if (fill.rows.length > spec.last - spec.first + 1) throw new Error(`GRA's schedule takes ${spec.last - spec.first + 1} rows at most.`);

  const cells = new Map<number, Array<[string, GraCell]>>();
  const put = (ref: string, value: GraCell) => {
    const m = REF_RE.exec(ref);
    if (!m) throw new Error(`Not a cell: ${ref}`);
    const row = Number(m[2]);
    cells.set(row, [...(cells.get(row) ?? []), [m[1], value]]);
  };
  for (const [ref, value] of Object.entries(fill.head)) put(ref, value);
  fill.rows.forEach((r, i) => {
    for (const [col, value] of Object.entries(r).sort((a, b) => colNumber(a[0]) - colNumber(b[0]))) {
      if (!/^[A-Z]{1,3}$/.test(col)) throw new Error(`Not a column: ${col}`);
      if (value === "") continue;
      put(`${col}${spec.first + i}`, value);
    }
  });
  for (const set of cells.values()) set.sort((a, b) => colNumber(a[0]) - colNumber(b[0]));

  const out: Record<string, Uint8Array> = {};
  const sheetXml = sheetWith(sheet, cells, strings);
  for (const [name, data] of Object.entries(files)) {
    if (name === spec.sheet) out[name] = strToU8(sheetXml);
    else if (name === "xl/sharedStrings.xml") out[name] = strToU8(strings.toXml());
    // Excel works the formulas out again on opening.
    else if (name === "xl/workbook.xml") out[name] = strToU8(strFromU8(data).replace(/<calcPr(?![^>]*fullCalcOnLoad)([^>]*?)(\/?)>/, '<calcPr$1 fullCalcOnLoad="1"$2>'));
    else out[name] = data;
  }
  return zipSync(out, { level: 6 });
}

/** The file type of an .xlsx. */
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
