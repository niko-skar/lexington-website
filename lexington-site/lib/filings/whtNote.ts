import "server-only";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

import { monthName, nextMonth, workingDayOnOrBefore, type Company, type WhtLine, WHT_WORDS } from "./shared";

// A supplier's statement of the tax kept back from the company's payments to them in a month (from the switch-over,
// Niko 3 Dec 2026: "let's build them"), from Tax & filings' WHT sheet ("Statement" on their row). It tells them why
// they were paid less and that it went to GRA. The company's name and TIN come from Tax & filings at run time.

const NAVY = rgb(62 / 255, 89 / 255, 108 / 255);
const PAPER = rgb(247 / 255, 244 / 255, 236 / 255);
const STONE = rgb(201 / 255, 194 / 255, 178 / 255);
const BRASS_LT = rgb(217 / 255, 194 / 255, 154 / 255);
const INK = rgb(21 / 255, 24 / 255, 26 / 255);
const SAGE = rgb(103 / 255, 115 / 255, 95 / 255);
const GREY = rgb(0.38, 0.38, 0.38);

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 48;
const CONTENT_W = PAGE_W - MARGIN * 2;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface WhtNoteData {
  month: string;
  company: Company | null;
  line: WhtLine;
  /** The month's WHT return as filed (the day, GRA's reference), or null while it isn't. */
  filed: { on: string; ref: string | null } | null;
  issuedOn: string;
}

/** The day the month's WHT is due at GRA: the 15th of the next month, a working day. */
export const whtDueDay = (month: string) => workingDayOnOrBefore(`${nextMonth(month)}-15`);

export async function buildWhtNote(data: WhtNoteData): Promise<Uint8Array> {
  const { line } = data;
  const kept = line.payments.filter((p) => p.kept > 0);
  const companyName = data.company?.name || "The company";
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Withholding tax kept back, ${monthName(data.month)}: ${line.name}`);
  pdf.setAuthor(companyName);
  pdf.setCreationDate(new Date());
  const page = pdf.addPage([PAGE_W, PAGE_H]);
  const serifBold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const clean = (font: PDFFont, text: string) => {
    const known = new Set(font.getCharacterSet());
    return Array.from(text.replace(/\s+/g, " "))
      .map((ch) => (known.has(ch.codePointAt(0) as number) ? ch : ch === "₵" ? "GHS " : "?"))
      .join("");
  };
  const draw = (text: string, x: number, y: number, font: PDFFont, size: number, color = INK, align: "left" | "right" = "left") => {
    const safe = clean(font, text);
    page.drawText(safe, { x: align === "right" ? x - font.widthOfTextAtSize(safe, size) : x, y, size, font, color });
  };
  const wrap = (text: string, font: PDFFont, size: number, maxWidth: number) => {
    const lines: string[] = [];
    let now = "";
    for (const word of clean(font, text).split(" ")) {
      const next = now ? `${now} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) > maxWidth && now) {
        lines.push(now);
        now = word;
      } else now = next;
    }
    if (now) lines.push(now);
    return lines;
  };
  const rule = (y: number) => page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.6, color: STONE });
  const label = (text: string, x: number, y: number) => draw(text.toUpperCase(), x, y, sansBold, 7.5, SAGE);

  // Header.
  page.drawRectangle({ x: 0, y: PAGE_H - 110, width: PAGE_W, height: 110, color: NAVY });
  draw(companyName, MARGIN, PAGE_H - 58, serifBold, 22, PAPER);
  if (data.company?.tin) draw(`TIN ${data.company.tin}`, MARGIN, PAGE_H - 80, sansBold, 8, BRASS_LT);
  draw("WITHHOLDING TAX KEPT BACK", PAGE_W - MARGIN, PAGE_H - 54, sansBold, 9, BRASS_LT, "right");
  draw(monthName(data.month), PAGE_W - MARGIN, PAGE_H - 80, serifBold, 18, PAPER, "right");

  // To.
  let y = PAGE_H - 150;
  label("To", MARGIN, y);
  draw(line.name, MARGIN, y - 26, serifBold, 20);
  draw(line.tin ? `TIN ${line.tin}` : "TIN not recorded", MARGIN, y - 44, sans, 10, GREY);
  label("Issued", PAGE_W - MARGIN - 120, y);
  draw(longDate(data.issuedOn), PAGE_W - MARGIN - 120, y - 18, sans, 11);
  y -= 66;
  rule(y);

  // The payments.
  y -= 28;
  const cols = [
    { name: "Paid on", x: MARGIN, right: false },
    { name: "Our ref", x: MARGIN + 82, right: false },
    { name: "Price", x: MARGIN + 270, right: true },
    { name: "Tax kept back", x: MARGIN + 370, right: true },
    { name: "Paid to you", x: PAGE_W - MARGIN, right: true },
  ];
  for (const c of cols) draw(c.name.toUpperCase(), c.x, y, sansBold, 7.5, SAGE, c.right ? "right" : "left");
  y -= 8;
  rule(y);
  for (const p of kept) {
    y -= 18;
    draw(longDate(p.date), cols[0].x, y, sans, 10);
    draw(p.ref ?? "", cols[1].x, y, sans, 10);
    draw(money(p.amount), cols[2].x, y, sans, 10, INK, "right");
    draw(money(p.kept), cols[3].x, y, sans, 10, INK, "right");
    draw(money(Math.round((p.amount - p.kept) * 100) / 100), cols[4].x, y, sans, 10, INK, "right");
  }
  y -= 12;
  rule(y);
  const sum = (f: (p: (typeof kept)[number]) => number) => Math.round(kept.reduce((n, p) => n + f(p), 0) * 100) / 100;
  y -= 18;
  draw("Total (GHS)", cols[0].x, y, sansBold, 10);
  draw(money(sum((p) => p.amount)), cols[2].x, y, sansBold, 10, INK, "right");
  draw(money(sum((p) => p.kept)), cols[3].x, y, sansBold, 10, INK, "right");
  draw(money(sum((p) => p.amount - p.kept)), cols[4].x, y, sansBold, 10, INK, "right");

  // What it is, and where it went.
  y -= 40;
  label("Withholding tax", MARGIN, y);
  draw(`${WHT_WORDS[line.type]} of the price, kept back from each payment above for the Ghana Revenue Authority.`, MARGIN + 120, y, sans, 10);
  y -= 22;
  label("Paid to GRA", MARGIN, y);
  draw(
    data.filed ? `On ${longDate(data.filed.on)}${data.filed.ref ? `, reference ${data.filed.ref}` : ""}, with the ${monthName(data.month)} return.` : `With the ${monthName(data.month)} return, due by ${longDate(whtDueDay(data.month))}.`,
    MARGIN + 120,
    y,
    sans,
    10
  );

  // Footer.
  const footerTop = 110;
  page.drawLine({ start: { x: MARGIN, y: footerTop }, end: { x: PAGE_W - MARGIN, y: footerTop }, thickness: 0.6, color: STONE });
  wrap(
    `This statement shows the withholding tax ${companyName} kept back from its payments to ${line.name} in ${monthName(data.month)} and paid to GRA under the Income Tax Act. Keep it with your tax records. It was made from the company's payment records and is valid without a signature.`,
    sans,
    8.5,
    CONTENT_W
  ).forEach((l, i) => draw(l, MARGIN, footerTop - 22 - i * 12, sans, 8.5, GREY));
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: 14, color: NAVY });
  return pdf.save();
}
