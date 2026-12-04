import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";

import { monthName, type Company, type DueItem, type FormKind, type Sheet } from "./shared";

// The month-end pack (Niko, 3 Dec 2026: "let's build them"; the tax plan's one sitting a month, before the 14th): a
// month's returns in one PDF, from Tax & filings' "Month-end pack". First what to file and pay at the sitting and by
// when, what to fix first (the figures' warnings) and who gets a WHT statement; then each return's figures, the boxes
// as GRA's portal asks them and the rows behind them. For him and the accountant. The company's name and TIN come from
// Tax & filings at run time.

const NAVY = rgb(62 / 255, 89 / 255, 108 / 255);
const PAPER = rgb(247 / 255, 244 / 255, 236 / 255);
const PAPER_DIM = rgb(237 / 255, 231 / 255, 216 / 255);
const STONE = rgb(201 / 255, 194 / 255, 178 / 255);
const BRASS_LT = rgb(217 / 255, 194 / 255, 154 / 255);
const INK = rgb(21 / 255, 24 / 255, 26 / 255);
const SAGE = rgb(103 / 255, 115 / 255, 95 / 255);
const GREY = rgb(0.4, 0.4, 0.4);
const AMBER = rgb(0.62, 0.38, 0.05);
const RED = rgb(0.68, 0.16, 0.12);

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 44;
const BOTTOM = 56;
const CONTENT_W = PAGE_W - MARGIN * 2;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const money = (n: number) => n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface PackReturn {
  form: FormKind;
  sheet: Sheet;
  /** The month's return in the calendar (the day it's due, filed or not); null: it doesn't start yet. */
  item: DueItem | null;
  /** Paid towards it so far: the expenses typed as this return's tax payment. */
  paid?: number;
}

export interface PackData {
  month: string;
  company: Company | null;
  today: string;
  returns: PackReturn[];
}

/** The month's warnings, each said once with the rows it's on (a VAT row by its day and buyer, the others by their name). */
export function fixFirst(returns: readonly PackReturn[]): Array<{ form: string; warn: string; rows: string[] }> {
  const out: Array<{ form: string; warn: string; rows: string[] }> = [];
  for (const r of returns) {
    if (r.sheet.practice) continue;
    const form = r.sheet.title.split(" · ")[0];
    for (const t of r.sheet.tables) {
      for (const row of t.rows) {
        if (!row.warn) continue;
        const who = (r.form === "vat" ? row.cells.slice(0, 2) : row.cells.slice(0, 1)).filter(Boolean).join(", ");
        // A row's warnings are joined with " · ": each counts apart, so one warning shared by many rows is said once.
        for (const warn of row.warn.split(" · ")) {
          const same = out.find((w) => w.form === form && w.warn === warn);
          if (same) same.rows.push(who);
          else out.push({ form, warn, rows: [who] });
        }
      }
    }
  }
  return out;
}

/** The pack's "this sitting" lines for a return: file and pay it, filed already, or not due yet. */
export function packTodo(r: PackReturn, today: string): { text: string; tone: "done" | "late" | "due" | "none" } {
  const { sheet, item } = r;
  const name = sheet.title.split(" · ")[0];
  if (!item) return { text: `${name}: ${sheet.practice ?? "doesn't start yet"}`, tone: "none" };
  if (item.record?.status === "filed") {
    return { text: `${name}: filed ${longDate(item.record.on)}${item.record.ref ? `, reference ${item.record.ref}` : ""}${item.record.paid ? `, GHS ${money(item.record.paid)} paid` : ""}.`, tone: "done" };
  }
  if (item.record?.status === "skipped") return { text: `${name}: not needed this month${item.record.note ? ` (${item.record.note})` : ""}.`, tone: "done" };
  const due = sheet.pay && sheet.pay.amount > 0 ? sheet.pay.amount : 0;
  const paid = r.paid ?? 0;
  const left = Math.round((due - paid) * 100) / 100;
  const pay = !due
    ? "nothing to pay this month: file it, or mark it not needed in Tax & filings"
    : paid > 0 && left < 0.5
      ? `GHS ${money(paid)} paid: file it, then tap Filed in Tax & filings`
      : paid > 0
        ? `GHS ${money(paid)} paid so far: file it and pay the other GHS ${money(left)} to ${sheet.pay!.to}`
        : `file it and pay GHS ${money(due)} to ${sheet.pay!.to}`;
  const late = item.by < today;
  return { text: `${name}: ${pay}, by ${longDate(item.by)}${late ? " (late)" : ""}.`, tone: late ? "late" : "due" };
}

export async function buildMonthPack(data: PackData): Promise<Uint8Array> {
  const companyName = data.company?.name || "The company";
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Month-end pack, ${monthName(data.month)}`);
  pdf.setAuthor(companyName);
  pdf.setCreationDate(new Date());
  const serifBold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // The built-in fonts know Western letters only: the cedi sign and anything else become something printable.
  const clean = (font: PDFFont, text: string) => {
    const known = new Set(font.getCharacterSet());
    return Array.from(String(text).replace(/\s+/g, " ").replace(/GH₵\s?/g, "GHS ").replace(/₵\s?/g, "GHS "))
      .map((ch) => (known.has(ch.codePointAt(0) as number) ? ch : ch === "✓" ? "Yes" : "?"))
      .join("");
  };
  const width = (text: string, font: PDFFont, size: number) => font.widthOfTextAtSize(clean(font, text), size);
  const wrap = (text: string, font: PDFFont, size: number, maxWidth: number): string[] => {
    const lines: string[] = [];
    let now = "";
    for (const word of clean(font, text).split(" ")) {
      const next = now ? `${now} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > maxWidth && now) {
        lines.push(now);
        now = word;
      } else now = next;
      // A word wider than the space (a long reference): cut it.
      while (font.widthOfTextAtSize(now, size) > maxWidth && now.length > 1) {
        let cut = now.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(now.slice(0, cut), size) > maxWidth) cut--;
        lines.push(now.slice(0, cut));
        now = now.slice(cut);
      }
    }
    if (now || !lines.length) lines.push(now);
    return lines;
  };

  let page: PDFPage = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  const draw = (text: string, x: number, at: number, font: PDFFont, size: number, color: RGB = INK, align: "left" | "right" = "left") => {
    const safe = clean(font, text);
    page.drawText(safe, { x: align === "right" ? x - font.widthOfTextAtSize(safe, size) : x, y: at, size, font, color });
  };
  const rule = (at: number, color: RGB = STONE) => page.drawLine({ start: { x: MARGIN, y: at }, end: { x: PAGE_W - MARGIN, y: at }, thickness: 0.6, color });
  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };
  /** Room for this much more on the page, or a new page. */
  const need = (h: number) => {
    if (y - h < BOTTOM) newPage();
  };
  const para = (text: string, size = 9.5, color: RGB = INK, font: PDFFont = sans, indent = 0) => {
    for (const line of wrap(text, font, size, CONTENT_W - indent)) {
      need(size + 4);
      draw(line, MARGIN + indent, y - size, font, size, color);
      y -= size + 4;
    }
  };
  const heading = (text: string) => {
    // Room for the heading and its first few figures, so a heading never sits alone at the foot of a page.
    need(120);
    y -= 14;
    draw(text, MARGIN, y - 16, serifBold, 16);
    y -= 24;
    rule(y);
    y -= 8;
  };
  const label = (text: string) => {
    need(30);
    y -= 6;
    draw(text.toUpperCase(), MARGIN, y - 8, sansBold, 7.5, SAGE);
    y -= 14;
  };

  // ---- the first page's band ----
  page.drawRectangle({ x: 0, y: PAGE_H - 112, width: PAGE_W, height: 112, color: NAVY });
  draw(companyName, MARGIN, PAGE_H - 56, serifBold, 22, PAPER);
  if (data.company?.tin) draw(`TIN ${data.company.tin}`, MARGIN, PAGE_H - 78, sansBold, 8, BRASS_LT);
  draw("MONTH-END PACK", PAGE_W - MARGIN, PAGE_H - 52, sansBold, 9, BRASS_LT, "right");
  draw(monthName(data.month), PAGE_W - MARGIN, PAGE_H - 78, serifBold, 18, PAPER, "right");
  y = PAGE_H - 140;
  const thisMonth = data.today.slice(0, 7);
  para(
    `Made ${longDate(data.today)} from the site app's expenses, Payday and buyers' payments.${data.month === thisMonth ? ` ${monthName(data.month)} isn't over: these are the figures so far.` : ""}`,
    9,
    GREY
  );

  // ---- this sitting ----
  label("This sitting");
  const tones = { done: SAGE, late: RED, due: INK, none: GREY } as const;
  for (const r of data.returns) {
    const todo = packTodo(r, data.today);
    const lines = wrap(todo.text, sans, 10, CONTENT_W - 14);
    need(lines.length * 14 + 2);
    draw(todo.tone === "done" ? "Done" : "•", MARGIN, y - 10, todo.tone === "done" ? sansBold : sans, todo.tone === "done" ? 6.5 : 10, tones[todo.tone]);
    lines.forEach((l, i) => draw(l, MARGIN + 22, y - 10 - i * 14, todo.tone === "late" ? sansBold : sans, 10, tones[todo.tone]));
    y -= lines.length * 14 + 2;
  }
  // The suppliers who get a statement of the tax kept back from them (the WHT sheet's "Statement").
  const wht = data.returns.find((r) => r.form === "wht")?.sheet;
  const statements = (wht?.tables ?? []).flatMap((t) => t.rows.filter((row) => row.link).map((row) => row.cells[0]));
  if (statements.length && !wht?.practice) {
    y -= 4;
    para(`Send the WHT statement (Tax & filings, the WHT figures, "Statement" on their row) to: ${statements.join(", ")}.`, 10);
  }

  // ---- fix first: every warning in the month's figures (the same one on many rows said once, with who) ----
  const warnings = fixFirst(data.returns);
  label(warnings.length ? `Fix first (${warnings.reduce((n, w) => n + w.rows.length, 0)})` : "Fix first");
  if (!warnings.length) para("Nothing: every row has what GRA needs.", 10, SAGE);
  for (const w of warnings) {
    const who = w.rows.length > 1 ? `${w.rows.length} rows (${w.rows.slice(0, 6).join("; ")}${w.rows.length > 6 ? `; and ${w.rows.length - 6} more` : ""})` : w.rows[0];
    para(`${w.form} · ${who}: ${w.warn}`, 9.5, AMBER);
  }

  // ---- each return ----
  for (const r of data.returns) {
    const { sheet } = r;
    heading(sheet.title);
    if (sheet.practice) para(sheet.practice, 9.5, AMBER, sansBold);
    // The boxes, as the portal asks them.
    for (const b of sheet.boxes) {
      const lines = wrap(b.label, b.strong ? sansBold : sans, 10, CONTENT_W - 140);
      need(lines.length * 14 + 4);
      if (b.strong) page.drawRectangle({ x: MARGIN - 4, y: y - lines.length * 14 - 2, width: CONTENT_W + 8, height: lines.length * 14 + 4, color: PAPER_DIM });
      lines.forEach((l, i) => draw(l, MARGIN, y - 11 - i * 14, b.strong ? sansBold : sans, 10));
      draw(money(b.amount), PAGE_W - MARGIN, y - 11, b.strong ? sansBold : sans, 10, INK, "right");
      y -= lines.length * 14 + 4;
      if (b.note) para(b.note, 8, GREY, sans, 10);
    }
    if (sheet.pay && sheet.pay.amount > 0) {
      y -= 2;
      para(`To pay: GHS ${money(sheet.pay.amount)} to ${sheet.pay.to}${r.item ? `, by ${longDate(r.item.by)}` : ""}.`, 10, INK, sansBold);
    }
    for (const n of sheet.notes) para(n, 8, GREY);

    // The rows behind the figures.
    for (const t of sheet.tables) {
      label(t.title);
      if (!t.rows.length) {
        para(t.empty, 9, GREY);
        continue;
      }
      table(t.columns, t.rows);
    }
  }

  // Page numbers.
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const text = clean(sans, `${companyName} · month-end pack · ${monthName(data.month)} · page ${i + 1} of ${pages.length}`);
    p.drawText(text, { x: MARGIN, y: 28, size: 7.5, font: sans, color: GREY });
  });
  return pdf.save();

  /** A table: each column as wide as its words need (shrunk to fit), figures to the right, the header again on a new page. */
  function table(columns: string[], rows: Sheet["tables"][number]["rows"]) {
    const SIZE = 8;
    const pad = 4;
    const figures = columns.map((_, c) => rows.every((r) => !r.cells[c] || /^[-\d,.\s%()]+$/.test(r.cells[c])));
    // As wide as the words (a little more, against rounding), the page's width in all; when that's too wide, the
    // figures keep theirs and the words share what's left.
    // (A heading's longest word fits whole: "PAYMENTS" over a column of one-figure counts broke as "PAYME / NTS".)
    const natural = columns.map((name, c) =>
      Math.min(170, Math.max(width(name.toUpperCase(), sansBold, 7) / 2, ...name.toUpperCase().split(/\s+/).map((word) => width(word, sansBold, 7)), ...rows.map((r) => width(r.cells[c] ?? "", sans, SIZE))) + pad * 2 + 2)
    );
    const sum = natural.reduce((a, b) => a + b, 0);
    const fixed = natural.reduce((n, w, c) => n + (figures[c] ? w : 0), 0);
    const keep = fixed < CONTENT_W * 0.6;
    const widths =
      sum <= CONTENT_W
        ? natural.map((w) => (w / sum) * CONTENT_W)
        : natural.map((w, c) => (figures[c] && keep ? w : Math.max(36, (w / (sum - (keep ? fixed : 0))) * (CONTENT_W - (keep ? fixed : 0)))));
    const xs = widths.map((_, c) => MARGIN + widths.slice(0, c).reduce((a, b) => a + b, 0));
    const header = () => {
      const lines = columns.map((name, c) => wrap(name.toUpperCase(), sansBold, 7, widths[c] - pad * 2));
      const h = Math.max(...lines.map((l) => l.length)) * 9 + 4;
      need(h + 14);
      lines.forEach((ls, c) => ls.forEach((l, i) => draw(l, figures[c] ? xs[c] + widths[c] - pad : xs[c] + pad, y - 8 - i * 9, sansBold, 7, SAGE, figures[c] ? "right" : "left")));
      y -= h;
      rule(y + 1);
    };
    header();
    for (const r of rows) {
      const cells = columns.map((_, c) => wrap(r.cells[c] ?? "", sans, SIZE, widths[c] - pad * 2));
      const warn = r.warn ? wrap(`! ${r.warn}`, sans, 7.5, CONTENT_W - pad * 2) : [];
      const h = Math.max(...cells.map((l) => l.length)) * 10 + warn.length * 9 + 5;
      if (y - h < BOTTOM) {
        newPage();
        header();
      }
      const color = r.muted ? GREY : INK;
      cells.forEach((ls, c) => ls.forEach((l, i) => draw(l, figures[c] ? xs[c] + widths[c] - pad : xs[c] + pad, y - 9 - i * 10, sans, SIZE, color, figures[c] ? "right" : "left")));
      const top = Math.max(...cells.map((l) => l.length)) * 10;
      warn.forEach((l, i) => draw(l, MARGIN + pad, y - top - 7 - i * 9, sans, 7.5, AMBER));
      y -= h;
      page.drawLine({ start: { x: MARGIN, y: y + 1 }, end: { x: PAGE_W - MARGIN, y: y + 1 }, thickness: 0.3, color: STONE });
    }
    y -= 6;
  }
}
