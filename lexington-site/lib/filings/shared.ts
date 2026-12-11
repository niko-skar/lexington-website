// Tax & filings (21 Nov 2026, Niko: "i've now registered the company so you need to make deadlines, and automated
// forms to submit super easy so I can remain fully compliant. including shortly VAT filings"). Olympian Developments
// Ltd was incorporated on 17 Nov 2026 (Form 3). This file holds what the company must file, when, and the figures for
// the monthly returns worked out from what the app already keeps (buyer payments, expenses, Payday's wages). It runs
// on the server and in the page alike (no server-only imports).
//
// Where each rule comes from (checked 21 Nov 2026):
// - VAT: the VAT Act 2025 (Act 1151) itself (Claude/Tax research has the text): return and payment by the last working
//   day of the next month even when nothing is owed (s.59(5), s.60(1)); tax invoices through GRA's E-VAT (s.43(2));
//   register within 30 days of passing GH₵750,000 in 12 months (s.6). 15% VAT + 2.5% NHIL + 2.5% GETFund.
// - PAYE and withholding tax: by the 15th of the next month (GRA's WHT page; PwC). GRA's own 2026 calendar moves a
//   15th on a weekend to the Friday before, so every date here moves back to a working day, never forward.
//   Casual (daily-paid) workers: 5% kept back (GRA's PAYE page). Salaries: the bands in force from 1 Sep 2026
//   (Income Tax (Amendment) Act 2026, GRA's PAYE page). WHT: goods 3%, works 5%, services 7.5% once a supplier's
//   payments pass GH₵2,000 in the year (GRA's WHT page).
// - SSNIT: 13% from the company and 5.5% from the employee; 13.5% to SSNIT and 5% to the Tier 2 trustee by the 14th.
// - Company tax: estimate in the first quarter, instalments 31 Mar / 30 Jun / 30 Sep / 31 Dec, return 4 months after
//   the year end (GRA's CIT page; PwC); Growth and Sustainability Levy 2.5% of profit before tax to 2028 (Act 1131).
// - Registrar: first annual return within 18 months of incorporation, then every year, with audited accounts (s.126
//   as the Registrar quotes it). Data Protection: register, renew every 2 years (DPC).
// Rules marked sure: false come from practice or second-hand sources: the page says to check them with the accountant.

import { isTaxOffice } from "@/lib/expenses/shared";

/* ---------- dates ---------- */

const DAY_MS = 86_400_000;
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

const toDate = (day: string) => new Date(`${day}T12:00:00Z`);
const toDay = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => toDay(new Date(toDate(day).getTime() + n * DAY_MS));
export const daysBetween = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);
const pad = (n: number) => String(n).padStart(2, "0");
export const dayOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** The last day of a month (m 1-12). */
export const lastDay = (y: number, m: number) => dayOf(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate());
/** "2026-11" -> "2026-12". */
export const nextMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
};
export const prevMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
};
export const addMonths = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  const ny = Math.floor(t / 12);
  const nm = (t % 12) + 1;
  return dayOf(ny, nm, Math.min(d, Number(lastDay(ny, nm).slice(8))));
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-11" -> "November 2026". */
export const monthName = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** Easter Sunday (Gregorian, the anonymous algorithm). */
function easter(y: number): string {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dayOf(y, month, day);
}

/**
 * Ghana's public holidays with a fixed or worked-out date. The two Eids follow the moon and are announced late, so
 * they're not here: dates only ever move earlier for a holiday, and the reminders start two weeks ahead anyway.
 */
export function holidays(y: number): Set<string> {
  const e = easter(y);
  const firstFridayDec = (() => {
    for (let d = 1; d <= 7; d += 1) if (new Date(Date.UTC(y, 11, d)).getUTCDay() === 5) return dayOf(y, 12, d);
    return dayOf(y, 12, 1);
  })();
  return new Set([
    dayOf(y, 1, 1), // New Year
    dayOf(y, 1, 7), // Constitution Day
    dayOf(y, 3, 6), // Independence Day
    addDays(e, -2), // Good Friday
    addDays(e, 1), // Easter Monday
    dayOf(y, 5, 1), // May Day
    dayOf(y, 7, 1), // Republic Day
    dayOf(y, 8, 4), // Founders' Day
    dayOf(y, 9, 21), // Kwame Nkrumah Memorial Day
    firstFridayDec, // Farmers' Day
    dayOf(y, 12, 25),
    dayOf(y, 12, 26),
  ]);
}
export function isWorkingDay(day: string): boolean {
  const w = toDate(day).getUTCDay();
  return w !== 0 && w !== 6 && !holidays(Number(day.slice(0, 4))).has(day);
}
/** The day itself if it's a working day, else the working day before it (filing early is always fine). */
export function workingDayOnOrBefore(day: string): string {
  let d = day;
  for (let i = 0; i < 10 && !isWorkingDay(d); i += 1) d = addDays(d, -1);
  return d;
}

/* ---------- the rules ---------- */

export type Freq = "once" | "monthly" | "quarterly" | "yearly" | "two-yearly";
export type FormKind = "vat" | "paye" | "wht" | "ssnit";
/** What switches a rule on: always, the VAT registration date, the first month the company pays the site, the DPC date. */
export type Starts = "now" | "vat" | "pay" | "dpc";

export interface Rule {
  id: string;
  name: string;
  who: string;
  freq: Freq;
  starts: Starts;
  /** Why it matters, in a line. */
  why: string;
  /** What to do, step by step. */
  how: string[];
  link: { label: string; url: string } | null;
  /** The law or source behind the date (null: a practical step, not a legal one). */
  basis: string | null;
  /** false: from practice or second-hand sources: the page says to check it with the accountant. */
  sure: boolean;
  /** The ready-to-file figures, for a monthly return. */
  form: FormKind | null;
  /** A one-off task: the day to aim for. */
  by?: string;
}

/**
 * Where the company files with GRA (11 Dec 2026): the Taxpayers' Portal. GRA's new ITAS portal (etax.gra.gov.gh) is a
 * pilot; GRA told the company that one not selected for it (a message on the Taxpayers' Portal says so) keeps filing here.
 */
const GRA = { label: "GRA's Taxpayers' Portal", url: "https://taxpayersportal.com/" };

/** The one-off things to set the company up (in the order to do them). */
export const SETUP: Rule[] = [
  {
    id: "bank",
    name: "Open the company's bank account",
    who: "Your bank",
    freq: "once",
    starts: "now",
    by: "2026-12-04",
    why: "The company's taxes, SSNIT and suppliers are paid from it, and buyers pay into it.",
    how: [
      "Take the certificate of incorporation, Form 3, the constitution and both directors' Ghana Cards to the bank.",
      "Ask for a cedi account and a dollar account in the company's name.",
    ],
    link: null,
    basis: null,
    sure: true,
    form: null,
  },
  {
    id: "gra-etax",
    name: "Sign the company up on GRA's Taxpayers' Portal",
    who: "GRA",
    freq: "once",
    starts: "now",
    by: "2026-12-11",
    why: "PAYE, withholding tax, company tax and VAT are all filed and paid there, from the company's own login.",
    how: [
      "On taxpayersportal.com (or the Ghana Taxpayers' App), tap SIGN UP and use the company's TIN. Pick where the code goes, then set a password.",
      "Under Your Tax Types, check the company has Corporate Income Tax, PAYE and Withholding Tax. VAT comes once the company registers for it (below).",
      "Don't use etax.gra.gov.gh: that's GRA's new system, still a pilot, and GRA says a company not picked for it files here.",
    ],
    link: GRA,
    basis: "GRA's message to the company, 11 Dec 2026",
    sure: true,
    form: null,
  },
  {
    id: "gra-record",
    name: "Fix the company's details at GRA",
    who: "GRA",
    freq: "once",
    starts: "now",
    by: "2027-01-15",
    why: "GRA's record of the company (ACCOUNT INFO on the portal) has no email, and says it was incorporated and started on 11 Dec 2026 (the certificate says 17 Nov 2026), with no business sector or region.",
    how: [
      "On the portal: ACCOUNT INFO, then UPDATE CONTACT, and add info@olympiandevelopments.com.",
      "For the dates, the sector (real estate development) and the region (Greater Accra), take the certificate of incorporation to the Legon Taxpayer Service Centre, or ask the accountant to.",
    ],
    link: GRA,
    basis: "The portal's Account Info, 11 Dec 2026",
    sure: true,
    form: null,
  },
  {
    id: "vat-register",
    name: "Register the company for VAT",
    who: "GRA",
    freq: "once",
    starts: "now",
    by: "2026-12-11",
    why: "A business must register within 30 days after its sales pass GH₵750,000 in 12 months. One apartment sale passes it, so register before the company takes sale money.",
    how: [
      "On the Taxpayers' Portal: Your Tax Types, then REGISTER FOR A TAX TYPE, and ask for VAT. Or apply at the Legon Taxpayer Service Centre, with the certificate of incorporation, Form 3 and the directors' Ghana Cards.",
      "When GRA confirms, type the date VAT starts under Company details below. The monthly VAT returns then appear here by themselves.",
    ],
    link: GRA,
    basis: "VAT Act 2025 (Act 1151) s.6",
    sure: true,
    form: null,
  },
  {
    id: "evat",
    name: "Ask GRA for E-VAT invoicing",
    who: "GRA",
    freq: "once",
    starts: "now",
    by: "2026-12-11",
    why: "Once registered, every VAT invoice has to come from GRA's E-VAT system, including one for each buyer payment.",
    how: ["Write to your Taxpayer Service Centre asking for the E-VAT system. GRA installs it free for businesses without their own invoicing system."],
    link: { label: "GRA's E-VAT page", url: "https://gra.gov.gh/e-vat/" },
    basis: "VAT Act 2025 (Act 1151) s.43(2)",
    sure: true,
    form: null,
  },
  {
    id: "orc-email",
    name: "Fix the company's email at the Registrar",
    who: "Registrar of Companies",
    freq: "once",
    starts: "now",
    by: "2026-12-11",
    why: "Form 3 says info@olypiandevelopment.com, which is misspelt, so the Registrar's emails won't reach you.",
    how: ["File a change of particulars on the Registrar's online portal with info@olympiandevelopments.com."],
    link: { label: "Registrar's website", url: "https://orc.gov.gh/" },
    basis: "Form 3, 20 Nov 2026",
    sure: true,
    form: null,
  },
  {
    id: "bop",
    name: "Get the Business Operating Permit",
    who: "Ayawaso West Municipal Assembly",
    freq: "once",
    starts: "now",
    by: "2026-12-31",
    why: "Form 3 shows the permit was asked for, but it has no reference number yet. It's renewed every year.",
    how: ["Ask the Assembly (or the Registrar's permit desk) for the permit and its reference number, and pay the fee."],
    link: null,
    basis: "Form 3 Part XII",
    sure: false,
    form: null,
  },
  {
    id: "ssnit-register",
    name: "Register with SSNIT as an employer",
    who: "SSNIT",
    freq: "once",
    starts: "now",
    by: "2026-12-31",
    why: "Before the company pays its first salaries. It then pays 13% on top of each salary and keeps back 5.5%.",
    how: [
      "Register at an SSNIT branch or on SSNIT's employer portal, and choose a Tier 2 pension trustee.",
      "Then add the staff on salaries under Company details below.",
    ],
    link: { label: "SSNIT's website", url: "https://www.ssnit.org.gh/" },
    basis: "National Pensions Act 2008 (Act 766)",
    sure: true,
    form: null,
  },
  {
    id: "tax-2026",
    name: "Ask the accountant about tax for 2026",
    who: "GRA",
    freq: "once",
    starts: "now",
    by: "2026-12-31",
    why: "The company started on 17 Nov 2026. GRA wants an estimate of each year's profit and quarterly instalments, so check what's needed for 17 Nov to 31 Dec 2026.",
    how: ["Ask your accountant. If an estimate is due, it's filed on the Taxpayers' Portal (File Your Returns, then DT 0102 Company Income Tax Self-Assessment Estimate)."],
    link: GRA,
    basis: "Income Tax Act 2015 (Act 896); GRA's company tax page",
    sure: false,
    form: null,
  },
  {
    id: "dpc",
    name: "Register with the Data Protection Commission",
    who: "Data Protection Commission",
    freq: "once",
    starts: "now",
    by: "2027-01-29",
    why: "The buyer portal and the customer list hold people's details. A company that keeps them must register, and renew every 2 years.",
    how: [
      "Register on the Commission's portal and pay the fee for the company's size.",
      "Type the date it's done under Company details below: the renewal then shows up here.",
    ],
    link: { label: "DPC registration", url: "https://app.dpc.gov.gh/register" },
    basis: "Data Protection Act 2012 (Act 843) s.27, s.50",
    sure: true,
    form: null,
  },
  {
    id: "fic",
    name: "Ask about anti-money-laundering (FIC)",
    who: "Financial Intelligence Centre",
    freq: "once",
    starts: "now",
    by: "2027-01-29",
    why: "Real estate businesses come under the Anti-Money Laundering Act. A suspicious payment must be reported within 24 hours, and cash payments may need reporting.",
    how: ["Ask your lawyer whether the company must register on the FIC's goAML portal, and who its reporting officer should be."],
    link: { label: "FIC goAML portal", url: "https://reporting.fic.gov.gh/Home" },
    basis: "Anti-Money Laundering Act 2020 (Act 1044)",
    sure: false,
    form: null,
  },
  {
    id: "gipa",
    name: "Check the investment authority (GIPA)",
    who: "Ghana Investment Promotion Authority",
    freq: "once",
    starts: "now",
    by: "2027-01-29",
    why: "A company with a shareholder recorded as foreign counts as having foreign participation. The GIPA Act 2026 dropped the minimum capital for joint ventures, but registering may still apply.",
    how: ["Check the nationalities on Form 3, then ask your lawyer. A shareholder who is also a Ghanaian citizen can ask the Registrar to record it."],
    link: null,
    basis: "GIPA Act 2026 (Act 1173)",
    sure: false,
    form: null,
  },
];

/** What comes back every month, quarter or year. */
export const RECURRING: Rule[] = [
  {
    id: "vat",
    name: "VAT return",
    who: "GRA",
    freq: "monthly",
    starts: "vat",
    why: "Every month from VAT registration, even a month with nothing to pay.",
    how: [
      "Check the figures: the VAT in each buyer payment, less the VAT on the company's bills.",
      "On the Taxpayers' Portal, open the month's VAT return (File Your Returns, once VAT is registered) and type in the boxes.",
      "Pay what it says by the same day.",
      "Tap Filed and type GRA's reference.",
    ],
    link: GRA,
    basis: "VAT Act 2025 (Act 1151) s.59(5), s.60",
    sure: true,
    form: "vat",
  },
  {
    id: "paye",
    name: "PAYE: workers' tax",
    who: "GRA",
    freq: "monthly",
    starts: "pay",
    why: "Tax kept back from wages: 5% of a daily-paid (casual) worker's pay, and the PAYE on each employee's pay.",
    how: [
      "Keep the tax back when paying (the figures show how much).",
      "After the month, open the figures and download GRA's PAYE schedule: it's GRA's own Excel file, filled in.",
      "On the Taxpayers' Portal: File Your Returns, FILE RETURN, Monthly P.A.Y.E Deductions Return. Pick the month, type the boxes as the figures show them, attach the file, answer the withholding tax question, then COMPLETE. A month with no wages: tick NIL RETURN.",
      "Pay it under Pay Your Taxes, then tap Filed here and type GRA's reference.",
    ],
    link: GRA,
    basis: "Income Tax Act 2015 (Act 896); GRA's PAYE page",
    sure: true,
    form: "paye",
  },
  {
    id: "wht",
    name: "Withholding tax on suppliers",
    who: "GRA",
    freq: "monthly",
    starts: "pay",
    why: "When paying a supplier, the company keeps back 3% for goods, 5% for building work and 7.5% for services once it has paid them over GH₵2,000 in the year, and 10% of a sales agent's commission.",
    how: [
      "Pay the supplier the price less the tax, and give them the statement of the tax kept back.",
      "After the month, open the figures and download GRA's withholding tax schedule: it's GRA's own Excel file, filled in.",
      "On the Taxpayers' Portal: File Your Returns, FILE RETURN, DT 110 Withholding Tax Return. Pick the month, attach the file, type the Total Withholding Tax Due, then COMPLETE. A month with nothing kept back: tick NIL RETURN.",
      "Pay it under Pay Your Taxes, then tap Filed here and type GRA's reference.",
    ],
    link: GRA,
    basis: "Income Tax Act 2015 (Act 896); GRA's withholding tax page",
    sure: true,
    form: "wht",
  },
  {
    id: "ssnit",
    name: "SSNIT contributions",
    who: "SSNIT",
    freq: "monthly",
    starts: "pay",
    why: "18.5% of each employee's pay: 13% from the company, 5.5% kept back from the employee.",
    how: ["Pay 13.5% to SSNIT with the month's contribution report.", "Pay the other 5% to your Tier 2 pension trustee.", "Tap Filed and type the payment reference."],
    link: { label: "SSNIT's website", url: "https://www.ssnit.org.gh/" },
    basis: "National Pensions Act 2008 (Act 766)",
    sure: true,
    form: "ssnit",
  },
  {
    id: "cit-estimate",
    name: "Company tax estimate",
    who: "GRA",
    freq: "yearly",
    starts: "now",
    why: "The year's expected profit, which the quarterly instalments are worked out from.",
    how: ["Your accountant files the estimate on the Taxpayers' Portal (DT 0102).", "While there's no profit yet, it can be nil."],
    link: GRA,
    basis: "GRA's company tax page (first quarter of the year)",
    sure: true,
    form: null,
  },
  {
    id: "cit-q",
    name: "Company tax instalment",
    who: "GRA",
    freq: "quarterly",
    starts: "now",
    why: "A quarter of the year's estimated company tax (25% of profit), with the Growth and Sustainability Levy (2.5% of profit before tax, to 2028).",
    how: ["Pay the instalment from the estimate on GRA's portal. A nil estimate means nothing to pay."],
    link: GRA,
    basis: "Revenue Administration Act 2016 (Act 915); GRA's company tax page; Growth and Sustainability Levy Act 2023 (Act 1095), extended by Act 1131",
    sure: true,
    form: null,
  },
  {
    id: "cit-return",
    name: "Company tax return",
    who: "GRA",
    freq: "yearly",
    starts: "now",
    why: "The year's return with the audited accounts, 4 months after the year ends.",
    how: ["Your accountant files the return (DT 0101) on the Taxpayers' Portal with the accounts audited by the company's auditor (on Form 3).", "Pay any tax still owed by the same day."],
    link: GRA,
    basis: "Revenue Administration Act 2016 (Act 915); GRA's company tax page",
    sure: true,
    form: null,
  },
  {
    id: "paye-annual",
    name: "Employer's annual PAYE return",
    who: "GRA",
    freq: "yearly",
    starts: "pay",
    why: "Every employee's pay and tax for the year.",
    how: ["File it on the Taxpayers' Portal (DT 0108, with GRA's annual schedules; the blank forms are in Drive under 9. Official/GRA templates). The monthly PAYE figures here add up to it."],
    link: GRA,
    basis: "Income Tax Act 2015 (Act 896); GRA: by 30 April",
    sure: true,
    form: null,
  },
  {
    id: "orc-annual",
    name: "Annual return to the Registrar",
    who: "Registrar of Companies",
    freq: "yearly",
    starts: "now",
    why: "The first within 18 months of incorporation, then every year, with the audited accounts. Late filing costs GH₵1,000 a month.",
    how: [
      "Approve the year's audited accounts first (at the annual general meeting, or by a written resolution of the shareholders) and re-appoint the auditor.",
      "File the return with the accounts on the Registrar's portal and pay the fee. As company secretary, this one is yours.",
    ],
    link: { label: "Registrar's website", url: "https://orc.gov.gh/" },
    basis: "Companies Act 2019 (Act 992) s.126",
    sure: false,
    form: null,
  },
  {
    id: "bop-renew",
    name: "Business Operating Permit renewal",
    who: "Ayawaso West Municipal Assembly",
    freq: "yearly",
    starts: "now",
    why: "The Assembly's permit is renewed each year.",
    how: ["Pay the year's permit fee at the Assembly and keep the permit."],
    link: null,
    basis: null,
    sure: false,
    form: null,
  },
  {
    id: "dpc-renew",
    name: "Data Protection renewal",
    who: "Data Protection Commission",
    freq: "two-yearly",
    starts: "dpc",
    why: "The registration lasts 2 years; the portal takes renewals from 3 months before.",
    how: ["Renew on the Commission's portal with the compliance report and the fee."],
    link: { label: "DPC registration", url: "https://app.dpc.gov.gh/register" },
    basis: "Data Protection Act 2012 (Act 843) s.50",
    sure: true,
    form: null,
  },
];

export const RULES: Rule[] = [...SETUP, ...RECURRING];
export const ruleById = (id: string) => RULES.find((r) => r.id === id) ?? null;

/* ---------- settings and records ---------- */

export interface Company {
  name: string;
  regNo: string;
  tin: string;
  incorporated: string;
  address: string;
  auditor: string;
  /** The company's GRA tax office, as the portal names it (e.g. "LEGON TSC"); "" when not typed. */
  taxOffice: string;
}
/**
 * The withholding tax kinds a supplier can be (GRA's withholding tax schedule, Taxpayers' Portal, Dec 2026, lists them
 * with these rates for a resident): goods, building work, services, a sales agent's commission, rent of a home, rent
 * of a business place.
 */
export type WhtType = "goods" | "works" | "services" | "commission" | "rent" | "rentBusiness" | "none";
export const WHT_KINDS: readonly WhtType[] = ["goods", "works", "services", "commission", "rent", "rentBusiness", "none"];
export const WHT_RATE: Record<Exclude<WhtType, "none">, number> = { goods: 3, works: 5, services: 7.5, commission: 10, rent: 8, rentBusiness: 15 };
export const WHT_WORDS: Record<WhtType, string> = {
  goods: "Goods 3%",
  works: "Building work 5%",
  services: "Services 7.5%",
  commission: "Sales agent's commission 10%",
  rent: "Rent of a home 8%",
  rentBusiness: "Rent of a business place 15%",
  none: "No WHT",
};
/** WHT on goods, building work and services applies once a supplier's payments in the year pass this (GRA: "exceeding GH¢2,000 per annum"). */
export const WHT_THRESHOLD = 2000;
/** The kinds the GH₵2,000 rule is for; a sales agent's commission and rent carry WHT from the first cedi. */
const WHT_SUPPLIES: ReadonlySet<WhtType> = new Set(["goods", "works", "services"]);
/** A supplier's details for the withholding tax return (Tax & filings' settings, by supplier name in lower case). */
export interface SupplierSet {
  type?: WhtType;
  /** Their TIN, or a person's Ghana Card number. */
  tin?: string;
  /** Their name on GRA's record (the portal's Verify TIN shows it), when it isn't the name the company uses. */
  gra?: string;
  /** Where their business is (GRA's schedule asks: "Location of business"), e.g. "Spintex, Accra". */
  place?: string;
  /** The contract's full amount, GH₵, when there is one (GRA's schedule asks; without it, what's been paid this year). */
  contract?: number;
}

/** GRA's categories of staff on the PAYE return (daily-paid workers are "Casual Staff"). */
export const STAFF_CATEGORIES = ["Juniors", "Seniors", "Management", "Part-time Employee", "Expatriate", "Others"] as const;
export type StaffCategory = (typeof STAFF_CATEGORIES)[number];

export interface Staff {
  id: string;
  name: string;
  /** GRA's category of staff. */
  category: StaffCategory;
  /** Their Ghana Card number (a person's TIN since 2021), or null. */
  card: string | null;
  /** Monthly gross salary, GH₵. */
  salary: number;
  /** On SSNIT (13% + 5.5%). */
  ssnit: boolean;
  /** From this month (YYYY-MM). */
  from: string;
  /** Until this month (YYYY-MM), or null. */
  until: string | null;
}

export interface FilingSettings {
  company: Company | null;
  /** The day VAT registration took effect (YYYY-MM-DD), or null. */
  vatFrom: string | null;
  /**
   * The switch-over (Niko, 3 Dec 2026: 1 January 2027): the first month the company pays the site's wages and suppliers
   * itself (YYYY-MM), or null. From then: no cash, suppliers' tax kept back, workers' 5% off their pay, the returns.
   */
  payFrom: string | null;
  /** Payday's workers are on SSNIT (5.5% off their pay, 13% from the company) from this month (YYYY-MM), or null: not (ask the accountant). */
  workersSsnitFrom: string | null;
  /** The day the company registered with the Data Protection Commission, or null. */
  dpcFrom: string | null;
  staff: Staff[];
  /** By supplier (lower case): the WHT kind, their TIN and what GRA's schedule asks about them. */
  suppliers: Record<string, SupplierSet>;
  /** By buyer id: their payments carry the company's VAT (true) or not (false); unset: buyers whose first payment is on or after the VAT date. */
  vatBuyers: Record<string, boolean>;
  /** By buyer payment key: GH₵ for one US$ on the day it was paid (Bank of Ghana's rate). */
  rates: Record<string, number>;
  /** The one-off tasks done: by rule id. */
  setup: Record<string, { at: string; by: string; note: string | null }>;
  /**
   * Payday's workers (by roll call id): their Ghana Card number, which GRA's PAYE return needs for each one, or that
   * they have none (Niko, 4 Dec 2026: "some of them are undocumented"): their tax is kept back and paid all the same.
   */
  workers: Record<string, { card?: string; noCard?: boolean }>;
}
export const EMPTY_SETTINGS: FilingSettings = { company: null, vatFrom: null, payFrom: null, workersSsnitFrom: null, dpcFrom: null, staff: [], suppliers: {}, vatBuyers: {}, rates: {}, setup: {}, workers: {} };

/** "GHA-123456789-0" (a Ghana Card) or a GRA TIN ("C0012345678"), tidied; null when it's neither. */
export function cleanCard(value: string): string | null {
  const v = value.trim().toUpperCase().replace(/\s+/g, "");
  const card = /^GHA-?(\d{9})-?(\d)$/.exec(v);
  if (card) return `GHA-${card[1]}-${card[2]}`;
  return /^[PCGEVQ]\d{9}[\dX]$/.test(v) ? v : null;
}

export interface FilingRecord {
  rule: string;
  period: string;
  /** Filed (and paid), or not needed this time. */
  status: "filed" | "skipped";
  /** The day it was filed. */
  on: string;
  ref: string | null;
  paid: number | null;
  note: string | null;
  by: string;
  at: string;
}
export const recordKey = (rule: string, period: string) => `${rule}:${period}`;

/* ---------- the calendar ---------- */

export interface DueItem {
  key: string;
  rule: string;
  period: string;
  /** "VAT return · November 2026". */
  title: string;
  who: string;
  /** The law's date. */
  legal: string;
  /** The day to file by: the law's date, or the working day before it. */
  by: string;
  /** Days from today to "by" (negative: late). */
  days: number;
  status: "filed" | "skipped" | "late" | "due" | "later";
  record: FilingRecord | null;
  form: FormKind | null;
  /** The figures' total to pay, when worked out (set by the server). */
  amount?: number | null;
  sure: boolean;
}

const QUARTER_ENDS = [
  [3, 31],
  [6, 30],
  [9, 30],
  [12, 31],
] as const;

/** Every period of a rule whose date is within [from, to], or late and not filed. */
function periods(rule: Rule, s: FilingSettings, firstYear: number, untilDay: string, monthlyUntil: string): Array<{ period: string; legal: string; title: string }> {
  const out: Array<{ period: string; legal: string; title: string }> = [];
  const lastYear = Number(untilDay.slice(0, 4)) + 1;
  if (rule.freq === "monthly") {
    const start = rule.starts === "vat" ? s.vatFrom?.slice(0, 7) : rule.starts === "pay" ? s.payFrom : null;
    if (!start) return out;
    for (let m = start; m <= monthlyUntil; m = nextMonth(m)) {
      const due = nextMonth(m);
      const [y, mm] = due.split("-").map(Number);
      const legal = rule.id === "vat" ? lastDay(y, mm) : dayOf(y, mm, rule.id === "ssnit" ? 14 : 15);
      out.push({ period: m, legal, title: `${rule.name} · ${monthName(m)}` });
    }
    return out;
  }
  if (rule.freq === "quarterly") {
    for (let y = Math.max(firstYear + 1, 2027); y <= lastYear; y += 1) {
      QUARTER_ENDS.forEach(([m, d], i) => out.push({ period: `${y}-Q${i + 1}`, legal: dayOf(y, m, d), title: `${rule.name} · Q${i + 1} ${y}` }));
    }
    return out;
  }
  if (rule.freq === "yearly") {
    for (let y = firstYear; y <= lastYear; y += 1) {
      if (rule.id === "cit-return") out.push({ period: String(y), legal: dayOf(y + 1, 4, 30), title: `${rule.name} · ${y}` });
      else if (rule.id === "cit-estimate" && y >= 2027) out.push({ period: String(y), legal: dayOf(y, 3, 31), title: `${rule.name} · ${y}` });
      else if (rule.id === "paye-annual" && s.payFrom && y >= Number(s.payFrom.slice(0, 4))) out.push({ period: String(y), legal: dayOf(y + 1, 4, 30), title: `${rule.name} · ${y}` });
      // The first within 18 months of incorporation (17 May 2028, with the accounts to the end of 2027), then yearly.
      else if (rule.id === "orc-annual" && y >= 2027) out.push({ period: String(y), legal: y === 2027 ? "2028-05-17" : dayOf(y + 1, 4, 30), title: `${rule.name} · ${y} accounts` });
      else if (rule.id === "bop-renew" && y >= 2027) out.push({ period: String(y), legal: dayOf(y, 3, 31), title: `${rule.name} · ${y}` });
    }
    return out;
  }
  if (rule.freq === "two-yearly" && s.dpcFrom) {
    for (let n = 1; n <= 5; n += 1) {
      const legal = addDays(addMonths(s.dpcFrom, 24 * n), -1);
      out.push({ period: legal.slice(0, 4), legal, title: `${rule.name} · ${legal.slice(0, 4)}` });
      if (legal > untilDay) break;
    }
  }
  return out;
}

/**
 * The company's calendar: every one-off task not done, and every return from a while ago (or late and not filed) to a
 * year ahead, soonest first.
 */
export function calendar(s: FilingSettings, records: Record<string, FilingRecord>, today: string, ahead = 400, back = 120): DueItem[] {
  const until = addDays(today, ahead);
  const since = addDays(today, -back);
  const firstYear = Number((s.company?.incorporated ?? "2026-11-17").slice(0, 4));
  const items: DueItem[] = [];
  // Monthly returns: this month's and next month's (the pattern is plain; a year of them would bury the rest).
  const monthlyUntil = nextMonth(today.slice(0, 7));
  for (const rule of RECURRING) {
    for (const p of periods(rule, s, firstYear, until, monthlyUntil)) {
      const by = workingDayOnOrBefore(p.legal);
      const record = records[recordKey(rule.id, p.period)] ?? null;
      const days = daysBetween(today, by);
      const status: DueItem["status"] = record ? record.status : days < 0 ? "late" : days <= 45 ? "due" : "later";
      if (by > until) continue;
      if (record && by < since) continue;
      items.push({ key: recordKey(rule.id, p.period), rule: rule.id, period: p.period, title: p.title, who: rule.who, legal: p.legal, by, days, status, record, form: rule.form, sure: rule.sure });
    }
  }
  return items.sort((a, b) => a.by.localeCompare(b.by) || a.title.localeCompare(b.title));
}

export interface SetupItem {
  rule: Rule;
  done: { at: string; by: string; note: string | null } | null;
  days: number;
}
export const setupList = (s: FilingSettings, today: string): SetupItem[] =>
  SETUP.map((rule) => ({ rule, done: s.setup[rule.id] ?? null, days: rule.by ? daysBetween(today, rule.by) : 0 }));

/* ---------- money ---------- */

export const round2 = (n: number) => Math.round(n * 100) / 100;
/** VAT 15%, NHIL 2.5%, GETFund 2.5% of the value before tax (Act 1151: each on the same value, 20% in all). */
export const VAT_PARTS = [
  { key: "vat", label: "VAT 15%", rate: 15 },
  { key: "nhil", label: "NHIL 2.5%", rate: 2.5 },
  { key: "getfund", label: "GETFund 2.5%", rate: 2.5 },
] as const;
export const VAT_TOTAL = 20;
/** A price with the VAT in it: its value before tax and each part of the tax. */
export function splitVat(gross: number, totalRate = VAT_TOTAL): { value: number; vat: number; nhil: number; getfund: number; tax: number } {
  const value = round2((gross * 100) / (100 + totalRate));
  const tax = round2(gross - value);
  const vat = round2((tax * 15) / VAT_TOTAL);
  const nhil = round2((tax * 2.5) / VAT_TOTAL);
  return { value, vat, nhil, getfund: round2(tax - vat - nhil), tax };
}

/** Monthly PAYE bands for residents: [band width, percent]. From 1 Sep 2026 (Income Tax (Amendment) Act 2026, GRA). */
const BANDS_2026: Array<[number, number]> = [
  [588, 0],
  [80, 5],
  [100, 10],
  [2900, 17.5],
  [16000, 25],
  [30332, 30],
  [Infinity, 35],
];
/** Before September 2026 (the 2024 bands). */
const BANDS_2024: Array<[number, number]> = [
  [490, 0],
  [110, 5],
  [130, 10],
  [3166.67, 17.5],
  [16000, 25],
  [30520, 30],
  [Infinity, 35],
];
const bandsFor = (month: string) => (month >= "2026-09" ? BANDS_2026 : BANDS_2024);
/** A month's PAYE bands as Payday's page takes them (in JSON, so the open top band's width is null). */
export const payeBands = (month: string): Array<[number | null, number]> => bandsFor(month).map(([width, pct]) => [Number.isFinite(width) ? width : null, pct]);
/** PAYE on a month's chargeable pay (after the employee's 5.5% SSNIT). */
export function payeOn(chargeable: number, month: string): number {
  let left = Math.max(0, chargeable);
  let tax = 0;
  for (const [width, pct] of bandsFor(month)) {
    const part = Math.min(left, width);
    tax += (part * pct) / 100;
    left -= part;
    if (left <= 0) break;
  }
  return round2(tax);
}
export const CASUAL_RATE = 5;
export const SSNIT_EMPLOYEE = 5.5;
export const SSNIT_EMPLOYER = 13;
export const SSNIT_TIER1 = 13.5;
export const SSNIT_TIER2 = 5;

/* ---------- the switch-over: tax kept back (Niko, 3 Dec 2026: "let's build them") ---------- */

/** The first Monday on or after a month's first day: the month's first pay week. */
export function firstMondayOf(month: string): string {
  let d = `${month}-01`;
  while (toDate(d).getUTCDay() !== 1) d = addDays(d, 1);
  return d;
}
/** The switch-over as a day ("2027-01-01"), or null when it isn't set. */
export const switchDay = (s: Pick<FilingSettings, "payFrom">) => (s.payFrom ? `${s.payFrom}-01` : null);

/**
 * When Payday keeps tax back: the first pay weeks (Mondays) taxed, and casual workers on SSNIT; with a month, that
 * month's PAYE bands for the employees' pay. Payday's page gets these at login.
 */
export interface WorkerTaxRules {
  from: string | null;
  ssnitFrom: string | null;
  bands?: Array<[number | null, number]>;
}
export const workerTaxRules = (s: Pick<FilingSettings, "payFrom" | "workersSsnitFrom">, month?: string): WorkerTaxRules => ({
  from: s.payFrom ? firstMondayOf(s.payFrom) : null,
  ssnitFrom: s.payFrom && s.workersSsnitFrom ? firstMondayOf(s.workersSsnitFrom < s.payFrom ? s.payFrom : s.workersSsnitFrom) : null,
  ...(month ? { bands: payeBands(month) } : {}),
});
/**
 * A casual worker's week from the switch-over (Niko, 3 Dec 2026: "Take it off their pay"): SSNIT's 5.5% when they're
 * on it, then 5% of the rest for GRA, both kept back; they're paid what's left. Payday's page (public/todo/rollcall.html,
 * workerTax) does the same sums: change both together.
 */
export function workerTax(week: string, earned: number, rules: WorkerTaxRules): { ssnit: number; tax: number; take: number } {
  const taxed = !!rules.from && week >= rules.from && earned > 0;
  const ssnit = taxed && rules.ssnitFrom && week >= rules.ssnitFrom ? round2((earned * SSNIT_EMPLOYEE) / 100) : 0;
  const tax = taxed ? round2(((earned - ssnit) * CASUAL_RATE) / 100) : 0;
  return { ssnit, tax, take: round2(earned - ssnit - tax) };
}
/**
 * An employee's payment from the switch-over (Niko, 4 Dec 2026: "choose between making a person a taxable employee or
 * just a casual worker"): PAYE, GRA's monthly bands on their pay so far this month (after SSNIT's 5.5%), less the
 * PAYE already kept back this month, and SSNIT the same way: 5.5% of their pay so far this month, less what was kept.
 * The month's payments then add up to what the PAYE and SSNIT returns work out on the month's pay (payeSheet,
 * ssnitSheet), to the pesewa; the first pay of a month carries the least PAYE. soFar: their pay as an employee earlier
 * in the month (by the day it was paid) and the PAYE and SSNIT kept from it. Payday's page (workerTax) does the same
 * sums: change both together.
 */
export function employeeTax(earned: number, soFar: { pay: number; tax: number; ssnit: number }, month: string): { ssnit: number; tax: number; take: number } {
  const pay = round2(soFar.pay + earned);
  const ssnit = Math.max(0, round2(round2((pay * SSNIT_EMPLOYEE) / 100) - soFar.ssnit));
  const tax = Math.max(0, round2(payeOn(chargeableOf(pay), month) - soFar.tax));
  return { ssnit, tax, take: round2(earned - ssnit - tax) };
}
/** An employee's pay less SSNIT's 5.5%: what PAYE is worked out on. */
export const chargeableOf = (pay: number) => round2(pay - round2((pay * SSNIT_EMPLOYEE) / 100));

/** A company payment the WHT rules look at: the money out for the Site or Event that isn't wages. */
export interface WhtPayment {
  id: string;
  ref: string | null;
  date: string;
  forWho: string;
  amount: number;
  supplier: string;
  description: string;
  category: string | null;
  costClass: string | null;
  wages?: boolean;
}
/** What the expense form needs for the tax kept back: the switch-over month and each supplier's WHT kind and TIN. */
export type SupplierTax = Pick<FilingSettings, "payFrom" | "suppliers">;
/** An expense as the WHT rules see it (null: money in, the steel machines' Payday line, or a payment of the company's own taxes: none are suppliers' payments). */
export function whtPaymentOf(x: {
  id: string;
  ref: string | null;
  date: string;
  kind?: string;
  forWho: string;
  amount: number;
  supplier: string;
  description: string;
  category: string | null;
  costClass: { name: string } | null;
  payday?: { kind: string } | null;
  taxPaid?: { form: string } | null;
}): WhtPayment | null {
  if (x.kind === "inflow" || x.payday?.kind === "machines" || x.taxPaid) return null;
  const wages = !!x.payday || isWages({ wages: null, machines: false, supplier: x.supplier, description: x.description });
  return { id: x.id, ref: x.ref, date: x.date, forWho: x.forWho, amount: x.amount, supplier: x.supplier, description: x.description, category: x.category, costClass: x.costClass?.name ?? null, wages };
}
/** The amount before a supplier's tax was kept back, from what was paid out (the bank's figure): the price whose tax leaves exactly that. */
export function beforeWht(paid: number, rate: number): number {
  const first = round2(paid / (1 - rate / 100));
  for (const d of [0, -0.01, 0.01, -0.02, 0.02]) {
    const g = round2(first + d);
    if (round2(g - round2((g * rate) / 100)) === round2(paid)) return g;
  }
  return first;
}
/** The supplier's WHT kind: as set for them, else the guess from this payment. */
export function whtTypeOf(x: Pick<WhtPayment, "supplier" | "category" | "costClass" | "description">, s: Pick<FilingSettings, "suppliers">): WhtType {
  return s.suppliers[supplierKey(x.supplier)]?.type ?? whtGuess({ category: x.category, costClass: x.costClass, supplier: x.supplier, description: x.description });
}
/** Payments in the order they were made (the day, then the number; one not saved yet comes after the day's others). */
const paidOrder = (a: Pick<WhtPayment, "date" | "ref" | "id">, b: Pick<WhtPayment, "date" | "ref" | "id">) =>
  a.date.localeCompare(b.date) ||
  (a.ref === b.ref ? 0 : a.ref === null ? 1 : b.ref === null ? -1 : a.ref.localeCompare(b.ref, "en", { numeric: true })) ||
  a.id.localeCompare(b.id);
/**
 * The WHT a payment carries: from the switch-over, once the supplier's payments in the year (since the switch-over)
 * pass GH₵2,000 with it, it and every later one carry it in full (goods, building work, services; a sales agent's
 * commission and rent from the first cedi). `others`: the other payments (any; the ones that count are picked here).
 * Null: none (before the switch-over, wages, no WHT for them, or still under GH₵2,000).
 */
export function whtFor(x: WhtPayment, others: readonly WhtPayment[], s: Pick<FilingSettings, "payFrom" | "suppliers">): { type: Exclude<WhtType, "none">; rate: number; tax: number; yearBefore: number } | null {
  const from = switchDay(s);
  if (!from || x.date < from || !COMPANY.has(x.forWho) || x.wages || !(x.amount > 0)) return null;
  const type = whtTypeOf(x, s);
  if (type === "none") return null;
  const key = supplierKey(x.supplier);
  const yearStart = x.date.slice(0, 4) === from.slice(0, 4) ? from : `${x.date.slice(0, 4)}-01-01`;
  const yearBefore = round2(
    others
      .filter((o) => o.id !== x.id && COMPANY.has(o.forWho) && !o.wages && o.date >= yearStart && o.date.slice(0, 4) === x.date.slice(0, 4) && supplierKey(o.supplier) === key && paidOrder(o, x) < 0)
      .reduce((n, o) => n + o.amount, 0)
  );
  if (WHT_SUPPLIES.has(type) && round2(yearBefore + x.amount) <= WHT_THRESHOLD) return null;
  return { type, rate: WHT_RATE[type], tax: round2((x.amount * WHT_RATE[type]) / 100), yearBefore };
}

/** The WHT kind a payment most likely is, from its category and cost type (each supplier can be set otherwise). */
export function whtGuess(x: { category: string | null; costClass: string | null; supplier: string; description: string }): WhtType {
  const text = `${x.costClass ?? ""} ${x.description}`.toLowerCase();
  const who = x.supplier.trim();
  // A bank's fees, Leo, and the company's own taxes (GRA, SSNIT, a pension trustee: lib/expenses/shared isTaxOffice).
  if (/\bbank (fee|charge)|\be-?levy\b|\bmomo fee\b/.test(text) || /^(fidelity bank|leo)$/i.test(who) || isTaxOffice(who)) return "none";
  // Companies abroad (ads, software): not this return (the sheet's notes say so).
  if (ABROAD_RE.test(who)) return "none";
  // An agent's fee for bringing a buyer (rent is never guessed: set it on the supplier).
  if (/\bcommission\b/.test(text)) return "commission";
  if (x.category === "Material") return "goods";
  if (/fuel|diesel|petrol|gas\b/.test(text)) return "goods";
  if (/security|guard|transport|haulage|delivery|truck hire|rental|\bhire\b|consult|survey|legal|lawyer|audit|accountant|advert|internet|airtime/.test(text)) return "services";
  if (/^labour|labour|mason|carpent|steel bend|bending|workmanship|plumb|electric(al)? work|tiling|painting|welding|contractor/.test(text)) return "works";
  if (x.category === "Service") return "services";
  return "goods";
}
export const supplierKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
/** Paid to companies abroad (card payments for ads and software). */
const ABROAD_RE = /^(google|meta|facebook|instagram|tiktok|linkedin|microsoft|apple|amazon|openai|anthropic|claude|vercel|sanity|intuit|quickbooks|canva|adobe|zoom)\b/i;
/** Wages: Payday's entries, and the ones typed in Expenses before Payday moved into the app (2 Nov 2026). */
export const isWages = (x: Pick<FormExpense, "wages" | "machines" | "supplier" | "description">) =>
  !!x.wages || (!x.machines && (/^site workers$/i.test(x.supplier.trim()) || /^wages\b/i.test(x.description.trim())));

/* ---------- the forms ---------- */

export interface FormExpense {
  id: string;
  ref: string | null;
  date: string;
  forWho: string;
  amount: number;
  vat: boolean;
  vatRate: number | null;
  supplier: string;
  description: string;
  category: string | null;
  costClass: string | null;
  receipt: boolean;
  /** The tax kept back from it (a supplier's WHT; Payday: the workers' tax and SSNIT), or null. */
  taxKept: number | null;
  /** Payday's wage lines (workers), or null: each worker's pay before tax, the tax and SSNIT kept back from it, and whether they were paid as an employee. */
  wages: Array<{ id: string; name: string; amount: number; tax: number; ssnit: number; at: string; employee?: boolean }> | null;
  machines: boolean;
  /** A payment of the company's own taxes: the return it paid (form, month), or null. */
  taxPaid?: { form: string; month: string } | null;
}
export interface FormBuyer {
  id: string;
  name: string;
  unit: string | null;
  payments: Array<{ key: string; amount: number; currency: "GHS" | "USD"; exchangeRate: number | null; date: string | null; method: string | null; receipt: string | null; evat?: string | null }>;
}
export interface FormInputs {
  expenses: FormExpense[];
  buyers: FormBuyer[];
  /** The last cedi rate a buyer payment used (a starting point for a dollar payment's rate). */
  lastRate: number | null;
}

export interface SheetRow {
  cells: string[];
  /** A button on the row: set this buyer's VAT, this payment's rate, this supplier's WHT kind. */
  action?: { kind: "buyer" | "rate" | "supplier" | "worker"; id: string; label: string };
  /** A file to download from the row (a supplier's statement of the tax kept back). */
  link?: { label: string; href: string };
  warn?: string;
  muted?: boolean;
}
export interface SheetTable {
  title: string;
  columns: string[];
  rows: SheetRow[];
  empty: string;
}
export interface Sheet {
  form: FormKind;
  period: string;
  title: string;
  /** Why these figures aren't for filing (a month before the start), or null. */
  practice: string | null;
  /** The return's boxes, in the order the portal asks (count: a number of people, not money). */
  boxes: Array<{ label: string; amount: number; strong?: boolean; note?: string; count?: boolean }>;
  tables: SheetTable[];
  notes: string[];
  /** What to pay, and to whom (null: nothing). */
  pay: { amount: number; to: string } | null;
  /** GRA's own schedule for the return, filled in (lib/filings/graFile.ts makes the file); null for none. */
  gra?: { fill: GraFill; note: string } | null;
}

/* ---------- GRA's own schedules (Taxpayers' Portal, downloaded 11 Dec 2026) ---------- */

/** A cell's value: text, or a number. */
export type GraCell = string | number;
/**
 * GRA's Excel schedules, kept as GRA made them in public/todo/gra (the portal's own downloads; its returns take them
 * as .xlsx). The app fills in the rows and the heading boxes; the version mark GRA put in each (BA12, AZ12), its
 * formulas, lists and locks stay. A newer GRA file: put it there and change these.
 */
export const GRA_FILES = {
  paye: { template: "PAYE_SCHEDULE_202609.xlsx", sheet: "xl/worksheets/sheet1.xml", first: 18, last: 517, mark: { cell: "BA12", text: "paye202609grra" } },
  wht: { template: "WITHHOLDING_TAX_SCHEDULE.xlsx", sheet: "xl/worksheets/sheet2.xml", first: 18, last: 530, mark: { cell: "AZ12", text: "wht2023grra" } },
} as const;
export interface GraFill {
  form: keyof typeof GRA_FILES;
  /** The heading boxes: cell (e.g. "D9") to its value. */
  head: Record<string, GraCell>;
  /** One per row from the first under the headings: column (e.g. "B") to its value, the formula columns too (what GRA's formula gives, so a program reading the file sees the sums). */
  rows: Array<Record<string, GraCell>>;
  /** The downloaded file's name. */
  name: string;
}

const money2 = (n: number) => n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (day: string) => toDate(day).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const inMonth = (day: string | null | undefined, month: string) => !!day && day.slice(0, 7) === month;
const COMPANY = new Set(["Site", "Event"]);

/** Does this buyer's money carry the company's VAT? Set by hand, else: their first payment is on or after the VAT date. */
export function buyerHasVat(b: { id: string; payments: ReadonlyArray<{ date?: string | null }> }, s: Pick<FilingSettings, "vatFrom" | "vatBuyers">): boolean {
  if (typeof s.vatBuyers[b.id] === "boolean") return s.vatBuyers[b.id];
  if (!s.vatFrom) return false;
  const first = b.payments.map((p) => p.date).filter((d): d is string => !!d).sort()[0];
  return !!first && first >= s.vatFrom;
}

/**
 * Does a buyer's payment on this day carry the company's VAT (1/6 of it is VAT, NHIL and GETFund; its receipt shows them,
 * and it needs an E-VAT invoice)? From the VAT date, for a buyer whose money carries it (the VAT return counts the same).
 */
export function paymentHasVat(b: { id: string; payments: ReadonlyArray<{ date?: string | null }> }, date: string | null, s: Pick<FilingSettings, "vatFrom" | "vatBuyers">): boolean {
  return !!s.vatFrom && !!date && date >= s.vatFrom && buyerHasVat(b, s);
}

interface VatMonth {
  output: { value: number; vat: number; nhil: number; getfund: number; tax: number };
  input: { gross: number; tax: number; vat: number; nhil: number; getfund: number };
  rows: { out: SheetRow[]; inp: SheetRow[] };
  missingRate: number;
}
function vatMonth(month: string, inputs: FormInputs, s: FilingSettings, from: string | null): VatMonth {
  const out: SheetRow[] = [];
  const output = { value: 0, vat: 0, nhil: 0, getfund: 0, tax: 0 };
  let missingRate = 0;
  for (const b of inputs.buyers) {
    const on = buyerHasVat(b, s);
    for (const p of b.payments) {
      if (!inMonth(p.date, month) || (from && p.date! < from)) continue;
      const rate = p.currency === "USD" ? (s.rates[p.key] ?? null) : 1;
      const ghs = rate ? round2(p.amount * rate) : null;
      const label = p.currency === "USD" ? `US$ ${p.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : `GH₵ ${money2(p.amount)}`;
      if (!on) {
        out.push({ cells: [short(p.date!), `${b.name}${b.unit ? ` (${b.unit})` : ""}`, p.receipt ?? "", label, "No company VAT", "", ""], muted: true, action: { kind: "buyer", id: b.id, label: "Change" } });
        continue;
      }
      if (ghs === null) {
        missingRate += 1;
        out.push({ cells: [short(p.date!), `${b.name}${b.unit ? ` (${b.unit})` : ""}`, p.receipt ?? "", label, "?", "?", "?"], warn: "Type the Bank of Ghana dollar rate for this day", action: { kind: "rate", id: p.key, label: "Rate" } });
        continue;
      }
      const x = splitVat(ghs);
      output.value += x.value;
      output.vat += x.vat;
      output.nhil += x.nhil;
      output.getfund += x.getfund;
      output.tax += x.tax;
      out.push({
        cells: [short(p.date!), `${b.name}${b.unit ? ` (${b.unit})` : ""}`, p.receipt ?? "", `${label}${p.currency === "USD" ? ` at ${rate}` : ""}`, money2(ghs), money2(x.value), money2(x.tax)],
        ...(from && p.evat === null ? { warn: "No E-VAT invoice number yet: issue it on GRA's E-VAT system, then type its number in Buyers" } : {}),
        action: p.currency === "USD" ? { kind: "rate", id: p.key, label: "Rate" } : { kind: "buyer", id: b.id, label: "Change" },
      });
    }
  }
  const inp: SheetRow[] = [];
  const input = { gross: 0, tax: 0, vat: 0, nhil: 0, getfund: 0 };
  for (const x of inputs.expenses) {
    if (!x.vat || !COMPANY.has(x.forWho) || !inMonth(x.date, month) || (from && x.date < from)) continue;
    const t = splitVat(x.amount, x.vatRate && x.vatRate > 0 ? x.vatRate : VAT_TOTAL);
    input.gross += x.amount;
    input.tax += t.tax;
    input.vat += t.vat;
    input.nhil += t.nhil;
    input.getfund += t.getfund;
    inp.push({ cells: [short(x.date), x.supplier, x.ref ?? "", x.description, money2(x.amount), money2(t.tax)], warn: x.receipt ? undefined : "No receipt photo: GRA only allows VAT with the company's VAT invoice" });
  }
  for (const k of ["value", "vat", "nhil", "getfund", "tax"] as const) output[k] = round2(output[k]);
  for (const k of ["gross", "tax", "vat", "nhil", "getfund"] as const) input[k] = round2(input[k]);
  return { output, input, rows: { out, inp }, missingRate };
}

/** The VAT credit carried into a month: each month's net from the VAT date, a credit carried on. */
function vatCredit(month: string, inputs: FormInputs, s: FilingSettings): number {
  if (!s.vatFrom) return 0;
  let credit = 0;
  for (let m = s.vatFrom.slice(0, 7); m < month; m = nextMonth(m)) {
    const v = vatMonth(m, inputs, s, s.vatFrom);
    const net = v.output.tax - v.input.tax - credit;
    credit = net < 0 ? round2(-net) : 0;
  }
  return credit;
}

export function vatSheet(month: string, inputs: FormInputs, s: FilingSettings): Sheet {
  const practice = !s.vatFrom
    ? "Practice only: type the day VAT registration starts under Company details, and the real returns start from that month."
    : month < s.vatFrom.slice(0, 7)
      ? `Practice only: the company's VAT starts ${short(s.vatFrom)} ${s.vatFrom.slice(0, 4)}.`
      : null;
  const from = practice ? null : s.vatFrom;
  // Practice months count every buyer's payments as the company's, to show what the figures would be.
  const counted: FilingSettings = practice ? { ...s, vatBuyers: Object.fromEntries(inputs.buyers.map((b) => [b.id, s.vatBuyers[b.id] ?? true])) } : s;
  const v = vatMonth(month, inputs, counted, from);
  const credit = practice ? 0 : vatCredit(month, inputs, s);
  const net = round2(v.output.tax - v.input.tax - credit);
  const notes = [
    "Each buyer payment counts in the month it's received (VAT Act 2025 s.39): the price includes VAT, so the VAT is 20/120 of it.",
    "Dollar payments count in cedis at the Bank of Ghana rate for the day: tap Rate on a dollar payment to type it.",
    "Only bills in the company's name with its TIN, from a VAT-registered supplier, let the company take their VAT off. Mark VAT on an expense when you log it.",
    "Every buyer payment needs an E-VAT invoice from GRA's system.",
  ];
  if (v.missingRate) notes.unshift(`${v.missingRate} dollar ${v.missingRate === 1 ? "payment has" : "payments have"} no rate yet, so ${v.missingRate === 1 ? "it isn't" : "they aren't"} counted.`);
  if (s.vatFrom && month === s.vatFrom.slice(0, 7)) {
    notes.push("First return: VAT paid on goods bought in the 4 months before registration and still on hand (6 months for equipment) may be claimed too (s.51(5)). Ask the accountant.");
  }
  return {
    form: "vat",
    period: month,
    title: `VAT return · ${monthName(month)}`,
    practice,
    boxes: [
      { label: "Sales at the standard rate (before tax)", amount: v.output.value },
      { label: "VAT 15% on sales", amount: v.output.vat },
      { label: "NHIL 2.5% on sales", amount: v.output.nhil },
      { label: "GETFund 2.5% on sales", amount: v.output.getfund },
      { label: "Tax on sales (output)", amount: v.output.tax, strong: true },
      { label: "Tax on purchases (input: VAT, NHIL, GETFund)", amount: v.input.tax },
      ...(credit ? [{ label: "Credit from last month", amount: credit }] : []),
      net >= 0 ? { label: "To pay", amount: net, strong: true } : { label: "Credit to carry to next month", amount: -net, strong: true },
    ],
    tables: [
      { title: "Sales: buyer payments received", columns: ["Day", "Buyer", "Receipt", "Paid", "GH₵ with VAT", "Before tax", "Tax"], rows: v.rows.out, empty: "No buyer payments this month." },
      { title: "Purchases with VAT", columns: ["Day", "Supplier", "Entry", "What", "Paid", "Tax in it"], rows: v.rows.inp, empty: "No expenses marked with VAT this month." },
    ],
    notes,
    pay: net > 0 ? { amount: net, to: "GRA" } : null,
  };
}

/**
 * Workers paid through Payday in a month: each worker's pay before tax, and the tax and SSNIT kept back from it,
 * added up (the steel machines aren't wages). A worker's pay as an employee and as a casual worker are apart (made an
 * employee in the middle of a month: some of each). wid: the roll call's id ("typed" for wages typed in Expenses).
 */
type WorkerMonth = { wid: string; name: string; employee: boolean; pay: number; tax: number; ssnit: number; payments: number };
function wagesIn(month: string, inputs: FormInputs): Map<string, WorkerMonth> {
  const byWorker = new Map<string, WorkerMonth>();
  for (const x of inputs.expenses) {
    if (!isWages(x) || x.machines || !COMPANY.has(x.forWho)) continue;
    // Wages typed in Expenses have no names: one line for all of them.
    if (!x.wages) {
      if (!inMonth(x.date, month)) continue;
      const w = byWorker.get("typed") ?? { wid: "typed", name: "Wages typed in Expenses (no names)", employee: false, pay: 0, tax: 0, ssnit: 0, payments: 0 };
      w.pay = round2(w.pay + x.amount);
      w.tax = round2(w.tax + (x.taxKept ?? 0));
      w.payments += 1;
      byWorker.set("typed", w);
      continue;
    }
    for (const l of x.wages) {
      const day = l.at.slice(0, 10);
      if (!inMonth(day, month)) continue;
      const employee = l.employee === true;
      const key = employee ? `${l.id}#employee` : l.id;
      const w = byWorker.get(key) ?? { wid: l.id, name: l.name, employee, pay: 0, tax: 0, ssnit: 0, payments: 0 };
      w.pay = round2(w.pay + l.amount);
      w.tax = round2(w.tax + (l.tax ?? 0));
      w.ssnit = round2(w.ssnit + (l.ssnit ?? 0));
      w.payments += 1;
      byWorker.set(key, w);
    }
  }
  return byWorker;
}
/** A casual worker's tax for the month: 5% of their pay after the SSNIT kept back. */
const casualTaxOf = (w: Pick<WorkerMonth, "pay" | "ssnit">) => round2(((w.pay - w.ssnit) * CASUAL_RATE) / 100);
const staffIn = (s: FilingSettings, month: string) => s.staff.filter((x) => x.from <= month && (!x.until || x.until >= month));

export function payeSheet(month: string, inputs: FormInputs, s: FilingSettings): Sheet {
  const practice = !s.payFrom
    ? "Practice only: set the switch-over month under Company details."
    : month < s.payFrom
      ? `Practice only: the switch-over is in ${monthName(s.payFrom)}.`
      : null;
  const all = [...wagesIn(month, inputs).values()]
    .map((w) => ({ ...w, card: w.wid === "typed" ? null : (s.workers[w.wid]?.card ?? null), noCard: w.wid !== "typed" && s.workers[w.wid]?.noCard === true }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const workers = all.filter((w) => !w.employee);
  // Employees paid in Payday (Niko, 4 Dec 2026: the roll call's Workers, "Employee"): PAYE on their month's pay after
  // SSNIT's 5.5%, as GRA's template works it out (Payday keeps it back the same way: employeeTax).
  const employees = all
    .filter((w) => w.employee)
    .map((w) => {
      const chargeable = chargeableOf(w.pay);
      return { ...w, ssnitDue: round2(w.pay - chargeable), chargeable, paye: payeOn(chargeable, month) };
    });
  const named = workers.filter((w) => w.wid !== "typed").length;
  const typed = workers.some((w) => w.wid === "typed");
  const casualPay = round2(workers.reduce((n, w) => n + w.pay, 0));
  const casualTax = round2(workers.reduce((n, w) => n + casualTaxOf(w), 0));
  const kept = round2(all.reduce((n, w) => n + w.tax, 0));
  const staff = staffIn(s, month).map((x) => {
    const ssnit = x.ssnit ? round2((x.salary * SSNIT_EMPLOYEE) / 100) : 0;
    const chargeable = round2(x.salary - ssnit);
    // GRA's schedule taxes a part-time employee 10% of their chargeable pay, not on the bands.
    const paye = x.category === "Part-time Employee" ? round2((chargeable * PART_TIME_RATE) / 100) : payeOn(chargeable, month);
    return { ...x, ssnitEmployee: ssnit, chargeable, paye };
  });
  const employeesTax = round2(employees.reduce((n, w) => n + w.paye, 0) + staff.reduce((n, x) => n + x.paye, 0));
  const total = round2(casualTax + employeesTax);
  const noCards = workers.filter((w) => w.noCard).length;
  const cardCell = (w: { card: string | null; noCard: boolean }) => w.card ?? (w.noCard ? "None" : "");
  const cardAction = (w: { wid: string; card: string | null; noCard: boolean }) => ({ action: { kind: "worker" as const, id: w.wid, label: w.card ? "Change" : w.noCard ? "No card" : "Card no." } });

  // The return's boxes, as the portal's Monthly P.A.Y.E Deductions Return asks: staff by category (expatriates and
  // management apart from the rest), then who started and stopped. Wages typed without names count in the money only.
  const top = staff.filter((x) => TOP_STAFF.has(x.category));
  const rest = staff.filter((x) => !TOP_STAFF.has(x.category));
  const topPay = round2(top.reduce((n, x) => n + x.salary, 0));
  const topTax = round2(top.reduce((n, x) => n + x.paye, 0));
  // A worker made an employee during the month was paid both ways: two rows in GRA's schedule (each taxed its own way),
  // one person in the counts.
  const both = new Set(employees.filter((e) => workers.some((w) => w.wid === e.wid)).map((e) => e.wid));
  const othersCount = named + employees.length - both.size + rest.length;
  const othersPay = round2(casualPay + employees.reduce((n, w) => n + w.pay, 0) + rest.reduce((n, x) => n + x.salary, 0));
  const othersTax = round2(total - topTax);
  const moves = staffMoves(month, inputs, s);

  // GRA's own schedule (DT 0107a): one row a person, in the template's columns; casual workers are juniors paid as
  // Resident-Casual (5%), Payday's employees juniors on the bands (Resident-Full-Time), with SSNIT.
  const rows: Array<Record<string, GraCell>> = [
    ...workers
      .filter((w) => w.wid !== "typed")
      .map((w) =>
        payeGraRow({
          tin: w.card,
          name: w.name,
          position: "JUNIOR",
          residency: "Resident-Casual",
          basic: w.pay,
          ssnit: w.ssnit > 0,
          remarks: [w.noCard ? "No Ghana Card" : "", both.has(w.wid) ? "Casual worker until made an employee this month" : ""].filter(Boolean).join("; ") || null,
        }),
      ),
    ...employees.map((w) => payeGraRow({ tin: w.card, name: w.name, position: "JUNIOR", residency: "Resident-Full-Time", basic: w.pay, ssnit: true, remarks: both.has(w.wid) ? "Made an employee this month (a casual worker before)" : null })),
    ...staff.map((x) => payeGraRow({ tin: x.card, name: x.name, position: GRA_POSITION[x.category] ?? "JUNIOR", residency: x.category === "Part-time Employee" ? "Resident-Part-Time" : "Resident-Full-Time", basic: x.salary, ssnit: x.ssnit, remarks: null })),
  ];
  const c = s.company;
  return {
    form: "paye",
    period: month,
    title: `PAYE · ${monthName(month)}`,
    practice,
    boxes: [
      { label: "Expatriate / management: number of staff", amount: top.length, count: true },
      { label: "Expatriate / management: total cash emolument", amount: topPay },
      { label: "Expatriate / management: tax deducted", amount: topTax },
      { label: `Others (senior, junior and casual staff): number of staff${typed ? " (wages typed without names aren't counted)" : ""}`, amount: othersCount, count: true },
      { label: "Others: total cash emolument", amount: othersPay },
      { label: "Others: tax deducted", amount: othersTax },
      { label: "Total: number of staff", amount: top.length + othersCount, count: true },
      { label: "Total: cash emolument", amount: round2(topPay + othersPay) },
      { label: "Total: tax deducted, to pay", amount: total, strong: true },
      { label: "Staff at the start of the month", amount: moves.start, count: true },
      { label: "Newly engaged during the month", amount: moves.engaged.length, count: true },
      { label: "Disengaged during the month", amount: moves.left.length, count: true },
      { label: "Staff at the end of the month", amount: moves.end, count: true },
      ...(!practice ? [{ label: "Of the workers' tax, kept back from their pay", amount: kept }] : []),
    ],
    tables: [
      {
        title: "Casual workers",
        columns: ["Worker", "Ghana Card", "Payments", "Pay", "Tax 5%", "Kept back", "Paid out"],
        rows: workers.map((w) => {
          const tax = casualTaxOf(w);
          const short = !practice && w.tax < tax - 0.01;
          return {
            cells: [w.name, cardCell(w), String(w.payments), money2(w.pay), money2(tax), money2(w.tax), money2(round2(w.pay - w.tax - w.ssnit))],
            ...(w.wid === "typed" ? {} : cardAction(w)),
            warn:
              [
                w.wid === "typed" ? "No names: GRA wants each worker by name and Ghana Card" : !w.card && !w.noCard ? "Type their Ghana Card number: GRA needs it" : "",
                short ? `${money2(round2(tax - w.tax))} wasn't kept back from their pay: the company pays it` : "",
              ]
                .filter(Boolean)
                .join(" · ") || undefined,
          };
        }),
        empty: "No wages paid in Payday this month.",
      },
      ...(employees.length
        ? [
            {
              title: "Employees paid in Payday",
              columns: ["Employee", "Ghana Card", "Payments", "Pay", "SSNIT 5.5%", "Taxable", "PAYE", "Kept back", "Paid out"],
              rows: employees.map((w) => {
                const short = !practice ? round2(w.paye - w.tax) : 0;
                const ssnitShort = !practice ? round2(w.ssnitDue - w.ssnit) : 0;
                return {
                  cells: [w.name, cardCell(w), String(w.payments), money2(w.pay), money2(w.ssnitDue), money2(w.chargeable), money2(w.paye), money2(w.tax), money2(round2(w.pay - w.tax - w.ssnit))],
                  ...cardAction(w),
                  warn:
                    [
                      !w.card ? "An employee needs a Ghana Card number: GRA and SSNIT take them by it. With none, pay them as a casual worker" : "",
                      short > 0.01 ? `${money2(short)} of PAYE wasn't kept back from their pay: the company pays it` : "",
                      short < -0.01 ? `${money2(-short)} more PAYE was kept back than their month's pay needs: give it back to them` : "",
                      ssnitShort > 0.01 ? `${money2(ssnitShort)} of SSNIT wasn't kept back from their pay: the company pays it` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || undefined,
                };
              }),
              empty: "",
            },
          ]
        : []),
      {
        title: "Staff on salaries",
        columns: ["Name", "Ghana Card", "Salary", "SSNIT 5.5%", "Taxable", "PAYE", "Take-home"],
        rows: staff.map((x) => ({
          cells: [x.name, x.card ?? "", money2(x.salary), money2(x.ssnitEmployee), money2(x.chargeable), money2(x.paye), money2(round2(x.salary - x.ssnitEmployee - x.paye))],
          warn: x.card ? undefined : "Add their Ghana Card number under Staff on salaries",
        })),
        empty: "No staff on salaries. Add them under Company details.",
      },
      ...(moves.engaged.length || moves.left.length
        ? [
            {
              title: "Started or stopped this month",
              columns: ["Name", "Ghana Card", "Change"],
              rows: [...moves.engaged.map((p) => ({ cells: [p.name, p.card ?? "", "Started"] })), ...moves.left.map((p) => ({ cells: [p.name, p.card ?? "", "Stopped"], muted: true }))],
              empty: "",
            },
          ]
        : []),
    ],
    notes: [
      "A casual worker is paid by the day for seasonal or on-and-off work, not more than 6 months in a row (Labour Act 2003). Anyone employed longer counts as an employee: ask the accountant which workers that is.",
      "From the switch-over, Payday keeps the tax back from each worker's pay: 5% from a casual worker (and SSNIT's 5.5% once they're on it), PAYE and SSNIT's 5.5% from an employee (set in the roll call's Workers). \"Paid out\" is what they got. Tax not kept back is still owed: the company pays it.",
      ...(noCards
        ? [`${noCards} ${noCards === 1 ? "worker has" : "workers have"} no Ghana Card: the 5% is kept back and paid all the same, but GRA's return asks for each worker's Ghana Card number. Ask the accountant how to list them.`]
        : []),
      ...(employees.length ? ["An employee's PAYE is worked out on their whole month's pay, as GRA's template does: Payday keeps it back that way, so the first pay of a month has the least taken off."] : []),
      "Staff at the start of the month: everyone paid the month before (none in the switch-over month). Engaged: paid now, not then; disengaged: paid then, not now. GRA's schedules for them (DT 0107B, DT 0107C) are optional on the return.",
      "PAYE uses the bands in force from 1 Sep 2026; a part-time employee pays 10%, as GRA's schedule works it out.",
    ],
    pay: total > 0 ? { amount: total, to: "GRA" } : null,
    gra: rows.length
      ? {
          fill: {
            form: "paye",
            head: graHead(c, { office: "G7", name: "D9", month: "U9", tin: "D11" }, month),
            rows: rows.slice(0, GRA_FILES.paye.last - GRA_FILES.paye.first + 1),
            name: `GRA-PAYE-schedule-${month}.xlsx`,
          },
          note: `GRA's own PAYE schedule (DT 0107a, the portal's September 2026 version) with the month's ${rows.length === 1 ? "row" : `${rows.length} rows`}${c ? " and the company's details" : ""} filled in. On the Monthly P.A.Y.E Deductions Return, attach it as it is under Employees' Monthly Schedule of Tax Deduction, and type the boxes above.`,
        }
      : null,
  };
}

/** GRA's schedule's words for a member of staff's position (its Position list). */
type GraPosition = "EXPATRIATE" | "MANAGEMENT" | "SENIOR" | "JUNIOR" | "OTHER";
const GRA_POSITION: Record<StaffCategory, GraPosition> = { Juniors: "JUNIOR", Seniors: "SENIOR", Management: "MANAGEMENT", "Part-time Employee": "JUNIOR", Expatriate: "EXPATRIATE", Others: "OTHER" };
/** The categories the PAYE return counts apart ("Expatriate / Management"); everyone else is "Others". */
const TOP_STAFF: ReadonlySet<StaffCategory> = new Set(["Expatriate", "Management"]);
/** A part-time employee's tax, % of their chargeable pay (GRA's PAYE schedule, Sep 2026). */
export const PART_TIME_RATE = 10;
/** A cached formula value: GRA's sum to 10 places (no float noise). */
const r10 = (n: number) => Math.round(n * 1e10) / 1e10;
/** PAYE on chargeable pay on the bands from 1 Sep 2026, not rounded (as GRA's schedule's formula gives it). */
function bandsExact(chargeable: number): number {
  let left = Math.max(0, chargeable);
  let tax = 0;
  for (const [width, pct] of BANDS_2026) {
    const part = Math.min(left, width);
    tax += (part * pct) / 100;
    left -= part;
    if (left <= 0) break;
  }
  return tax;
}
/**
 * One person's row on GRA's PAYE schedule (DT 0107a, Sep 2026), basic pay only (no allowances, bonus, benefits or
 * overtime): the boxes typed (B to H, AC) and what GRA's formulas then give (I, M, O, S, U, V, W, Y, AA).
 */
export function payeGraRow(x: { tin: string | null; name: string; position: GraPosition; residency: "Resident-Full-Time" | "Resident-Part-Time" | "Resident-Casual" | "Non-Resident"; basic: number; ssnit: boolean; remarks: string | null }): Record<string, GraCell> {
  const F = round2(x.basic);
  const I = x.ssnit ? (F * SSNIT_EMPLOYEE) / 100 : 0;
  const V = F - I;
  const W = x.residency === "Resident-Casual" ? (V * CASUAL_RATE) / 100 : x.residency === "Resident-Part-Time" ? (V * PART_TIME_RATE) / 100 : x.residency === "Non-Resident" ? V * 0.25 : bandsExact(V);
  return {
    ...(x.tin ? { B: x.tin } : {}),
    C: x.name,
    D: x.position,
    E: x.residency,
    F,
    G: "N",
    H: x.ssnit ? "Y" : "N",
    I: r10(I),
    M: 0,
    O: F,
    S: F,
    U: r10(I),
    V: r10(V),
    W: r10(W),
    Y: 0,
    AA: r10(W),
    ...(x.remarks ? { AC: x.remarks } : {}),
  };
}
/** The heading boxes of a GRA schedule: the tax office, the company's name, the month (MM/YYYY) and its TIN. */
function graHead(c: Company | null, at: { office: string; name: string; month: string; tin: string }, month: string): Record<string, GraCell> {
  return {
    [at.month]: `${month.slice(5, 7)}/${month.slice(0, 4)}`,
    ...(c?.taxOffice ? { [at.office]: c.taxOffice } : {}),
    ...(c?.name ? { [at.name]: c.name } : {}),
    ...(c?.tin ? { [at.tin]: c.tin } : {}),
  };
}

/** A person on the payroll in a month: Payday's workers by their roll call id, and the staff on salaries. */
type OnPay = { key: string; name: string; card: string | null };
function onPay(month: string, inputs: FormInputs, s: FilingSettings): Map<string, OnPay> {
  const people = new Map<string, OnPay>();
  for (const w of wagesIn(month, inputs).values()) if (w.wid !== "typed") people.set(`w:${w.wid}`, { key: `w:${w.wid}`, name: w.name, card: s.workers[w.wid]?.card ?? null });
  for (const x of staffIn(s, month)) people.set(`s:${x.id}`, { key: `s:${x.id}`, name: x.name, card: x.card });
  return people;
}
/**
 * The PAYE return's staff movement: at the start of the month (everyone on the payroll the month before; nobody in the
 * switch-over month, the company's first), the newly engaged, the disengaged, and at the end (this month's).
 */
export function staffMoves(month: string, inputs: FormInputs, s: FilingSettings): { start: number; engaged: OnPay[]; left: OnPay[]; end: number } {
  const now = onPay(month, inputs, s);
  const before = s.payFrom === month ? new Map<string, OnPay>() : onPay(prevMonth(month), inputs, s);
  const byName = (a: OnPay, b: OnPay) => a.name.localeCompare(b.name);
  return {
    start: before.size,
    engaged: [...now.values()].filter((p) => !before.has(p.key)).sort(byName),
    left: [...before.values()].filter((p) => !now.has(p.key)).sort(byName),
    end: now.size,
  };
}

export function ssnitSheet(month: string, inputs: FormInputs, s: FilingSettings): Sheet {
  const practice = !s.payFrom ? "Practice only: set the switch-over month under Company details." : month < s.payFrom ? `Practice only: the switch-over is in ${monthName(s.payFrom)}.` : null;
  const staff = staffIn(s, month).filter((x) => x.ssnit);
  const parts = (name: string, salary: number, employee = round2((salary * SSNIT_EMPLOYEE) / 100)) => {
    const employer = round2((salary * SSNIT_EMPLOYER) / 100);
    const tier1 = round2((salary * SSNIT_TIER1) / 100);
    return { x: { name, salary }, employee, employer, tier1, tier2: round2(employee + employer - tier1) };
  };
  const paid = [...wagesIn(month, inputs).values()];
  // Payday's employees: SSNIT's 5.5% of their pay (owed whatever was kept back). Casual workers on SSNIT (set under
  // Company details): what was kept back from their pay is their 5.5%.
  const onSsnit = paid.filter((w) => w.employee || w.ssnit > 0).sort((a, b) => a.name.localeCompare(b.name));
  const rows = [...staff.map((x) => parts(x.name, x.salary)), ...onSsnit.map((w) => (w.employee ? parts(w.name, w.pay, round2(w.pay - chargeableOf(w.pay))) : parts(w.name, w.pay, w.ssnit)))];
  const tier1 = round2(rows.reduce((n, r) => n + r.tier1, 0));
  const tier2 = round2(rows.reduce((n, r) => n + r.tier2, 0));
  const workers = paid.length - onSsnit.length;
  return {
    form: "ssnit",
    period: month,
    title: `SSNIT · ${monthName(month)}`,
    practice,
    boxes: [
      { label: `Pay on SSNIT (${rows.length} ${rows.length === 1 ? "person" : "people"})`, amount: round2(rows.reduce((n, r) => n + r.x.salary, 0)) },
      { label: "Kept back from their pay, 5.5%", amount: round2(rows.reduce((n, r) => n + r.employee, 0)) },
      { label: "From the company, 13%", amount: round2(rows.reduce((n, r) => n + r.employer, 0)) },
      { label: "To SSNIT (Tier 1), 13.5%", amount: tier1, strong: true },
      { label: "To the Tier 2 trustee, 5%", amount: tier2, strong: true },
    ],
    tables: [
      { title: "On SSNIT", columns: ["Name", "Pay", "Employee 5.5%", "Company 13%", "Tier 1 13.5%", "Tier 2 5%"], rows: rows.map((r) => ({ cells: [r.x.name, money2(r.x.salary), money2(r.employee), money2(r.employer), money2(r.tier1), money2(r.tier2)] })), empty: "No one on SSNIT: no employees this month (make a worker an employee in the roll call's Workers, or add staff on salaries under Company details)." },
    ],
    notes: [
      "Each salary counts as basic salary here. If someone gets allowances on top, give the accountant their basic salary.",
      ...(workers ? [`${workers} daily-paid ${workers === 1 ? "worker was" : "workers were"} paid this month without SSNIT: ask the accountant whether SSNIT covers them, then set the month they start under Company details.`] : []),
    ],
    pay: tier1 + tier2 > 0 ? { amount: round2(tier1 + tier2), to: "SSNIT and the Tier 2 trustee" } : null,
  };
}

/** The company's payments to suppliers, for the WHT rules: its money out that isn't wages (PAYE) or the steel machines' Payday line. */
export const whtPayments = (inputs: FormInputs): Array<WhtPayment & { taxKept: number | null }> =>
  inputs.expenses.filter((x) => COMPANY.has(x.forWho) && !isWages(x) && !x.machines && !x.taxPaid).map((x) => ({ ...x, wages: false }));

/** One supplier's WHT in a month (by kind, as GRA's return lists them). */
export interface WhtLine {
  key: string;
  name: string;
  tin: string | null;
  type: Exclude<WhtType, "none"> | "none";
  payments: Array<{ id: string; ref: string | null; date: string; amount: number; tax: number; kept: number }>;
  /** This month's payments. */
  month: number;
  /** The year so far, to the month's end. */
  year: number;
  /** The payments that carry WHT, and the WHT on them (what was kept back, when that's more). */
  gross: number;
  tax: number;
  kept: number;
}
/** The suppliers paid in a month and the WHT each payment carries (lib: whtFor). Before the switch-over: as if it had started that January. */
export function whtLines(month: string, inputs: FormInputs, s: FilingSettings): { lines: WhtLine[]; practice: string | null } {
  const practice = !s.payFrom ? "Practice only: set the switch-over month under Company details." : month < s.payFrom ? `Practice only: the switch-over is in ${monthName(s.payFrom)}.` : null;
  const year = month.slice(0, 4);
  const rules = practice ? { ...s, payFrom: `${year}-01` } : s;
  const yearStart = switchDay(rules)!.slice(0, 4) === year ? switchDay(rules)! : `${year}-01-01`;
  const all = whtPayments(inputs);
  const byKey = new Map<string, WhtLine>();
  for (const x of all.filter((p) => inMonth(p.date, month)).sort(paidOrder)) {
    const w = whtFor(x, all, rules);
    const type = w?.type ?? whtTypeOf(x, s);
    const key = supplierKey(x.supplier);
    const id = `${key}|${type}`;
    const set = s.suppliers[key] ?? {};
    const line = byKey.get(id) ?? { key, name: x.supplier.trim() || "(no supplier name)", tin: set.tin ?? null, type, payments: [], month: 0, year: 0, gross: 0, tax: 0, kept: 0 };
    const kept = x.taxKept ?? 0;
    const tax = Math.max(w?.tax ?? 0, kept);
    line.payments.push({ id: x.id, ref: x.ref, date: x.date, amount: x.amount, tax, kept });
    line.month = round2(line.month + x.amount);
    if (tax > 0) line.gross = round2(line.gross + x.amount);
    line.tax = round2(line.tax + tax);
    line.kept = round2(line.kept + kept);
    byKey.set(id, line);
  }
  const monthEnd = lastDay(Number(year), Number(month.slice(5, 7)));
  for (const line of byKey.values()) {
    const theirs = all.filter((p) => supplierKey(p.supplier) === line.key && p.date >= yearStart && p.date <= monthEnd).sort(paidOrder);
    line.year = round2(theirs.reduce((n, p) => n + p.amount, 0));
    // Their name as first written this year.
    line.name = theirs[0]?.supplier.trim() || line.name;
  }
  return { lines: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type)), practice };
}

export function whtSheet(month: string, inputs: FormInputs, s: FilingSettings): Sheet {
  const { lines, practice } = whtLines(month, inputs, s);
  const rows: SheetRow[] = lines.map((l) => {
    const short = !practice && l.kept < l.tax - 0.01;
    const set = s.suppliers[l.key] ?? {};
    return {
      cells: [l.name, l.tin ?? "", String(l.payments.length), money2(l.month), money2(l.year), WHT_WORDS[l.type], money2(l.tax), money2(l.kept)],
      action: { kind: "supplier", id: l.key, label: "Change" },
      ...(l.kept > 0 ? { link: { label: "Statement", href: `/api/filings/wht-note?month=${month}&supplier=${encodeURIComponent(l.key)}&kind=${l.type}` } } : {}),
      muted: l.tax === 0,
      warn:
        [
          l.tax > 0 && !l.tin ? "Type their TIN, or a person's Ghana Card number" : "",
          l.tax > 0 && !set.place ? "Where's their business? GRA's schedule asks" : "",
          short ? `${money2(round2(l.tax - l.kept))} wasn't kept back from them: the company pays it` : "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
    };
  });
  const kept = round2(lines.reduce((n, l) => n + l.kept, 0));
  // GRA's own schedule (DT 110): a row for each supplier and kind with tax this month. GRA's formulas work out the rate
  // (H) and the tax (I) from the kind (G); they're filled in here as those formulas give them.
  const graRows: Array<Record<string, GraCell>> = lines
    .filter((l) => l.tax > 0 && l.type !== "none")
    .map((l) => {
      const set = s.suppliers[l.key] ?? {};
      const type = l.type as Exclude<WhtType, "none">;
      const rate = WHT_RATE[type] / 100;
      const contract = set.contract && set.contract >= l.gross ? set.contract : Math.max(l.year, l.gross);
      return {
        A: "RESIDENT",
        ...(l.tin ? { B: l.tin } : {}),
        C: set.gra || l.name,
        ...(set.place ? { D: set.place } : {}),
        E: round2(contract),
        F: l.gross,
        G: GRA_WHT_TYPE[type],
        H: rate,
        I: r10(rate * l.gross),
      };
    });
  // What the return's Total Withholding Tax Due box takes: the schedule's own total (GRA's rate on each line's payments).
  const total = round2(lines.filter((l) => l.type === "none").reduce((n, l) => n + l.tax, 0) + graRows.reduce((n, r) => n + Number(r.I), 0));
  const c = s.company;
  return {
    form: "wht",
    period: month,
    title: `Withholding tax · ${monthName(month)}`,
    practice,
    boxes: [
      { label: "Payments with WHT this month", amount: round2(lines.reduce((n, l) => n + l.gross, 0)) },
      { label: "Total withholding tax due, to pay", amount: total, strong: true },
      ...(!practice ? [{ label: "Of it, kept back from suppliers", amount: kept }] : []),
    ],
    tables: [{ title: "Suppliers paid this month", columns: ["Supplier", "TIN", "Payments", "This month", "This year", "Kind", "WHT", "Kept back"], rows, empty: "No suppliers paid this month." }],
    notes: [
      "Goods 3%, building work 5%, services 7.5%, from the payment that takes a supplier over GH₵2,000 in the year; a sales agent's commission 10%, rent 8% (a home) or 15% (a business place), from the first cedi. Tap Change to set a supplier's kind, TIN, where their business is and any contract; the guess comes from the expense's category.",
      "Check a supplier's TIN and their name on GRA's record on the Taxpayers' Portal: More Services, then Verify Tax Identification Number (TIN).",
      "The expense form says what to keep back when you log the payment. Tax not kept back is still owed: the company pays it from its own money.",
      "Wages aren't here (they're in PAYE), and nor are House or Niko entries.",
      "Payments to companies abroad (Google, Meta, software) aren't on this return: ask the accountant about tax on services bought from abroad.",
      "A person with no TIN: their Ghana Card number is their TIN.",
    ],
    pay: total > 0 ? { amount: total, to: "GRA" } : null,
    gra: graRows.length
      ? {
          fill: {
            form: "wht",
            head: graHead(c, { office: "F6", name: "B12", month: "C9", tin: "C14" }, month),
            rows: graRows.slice(0, GRA_FILES.wht.last - GRA_FILES.wht.first + 1),
            name: `GRA-withholding-tax-schedule-${month}.xlsx`,
          },
          note: `GRA's own withholding tax schedule (DT 110) with the month's ${graRows.length === 1 ? "supplier" : `${graRows.length} suppliers`}${c ? " and the company's details" : ""} filled in. On the Withholding Tax Return, attach it as it is and type ${money2(total)} in Total Withholding Tax Due. The contract amount is the contract you typed for the supplier, else what they've been paid this year.`,
        }
      : null,
  };
}
/** The WHT kinds as GRA's schedule lists them (its WHT TYPE list; the rates come from its formula). */
const GRA_WHT_TYPE: Record<Exclude<WhtType, "none">, string> = {
  goods: "GOODS",
  works: "WORKS",
  services: "SERVICES",
  commission: "COMMISSION TO A SALES AGENT",
  rent: "RENT",
  rentBusiness: "RENT NON-RESIDENTIAL",
};

export function sheetFor(form: FormKind, period: string, inputs: FormInputs, s: FilingSettings): Sheet {
  if (form === "vat") return vatSheet(period, inputs, s);
  if (form === "paye") return payeSheet(period, inputs, s);
  if (form === "ssnit") return ssnitSheet(period, inputs, s);
  return whtSheet(period, inputs, s);
}

/** A sheet as CSV for Excel: the boxes, then each table. */
export function sheetCsv(sheet: Sheet, company: Company | null): string {
  const q = (v: string | number) => {
    const t = String(v);
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const lines: string[] = [];
  lines.push(q(sheet.title));
  if (company) lines.push([q(company.name), q(`TIN ${company.tin}`)].join(","));
  if (sheet.practice) lines.push(q(sheet.practice));
  lines.push("");
  for (const b of sheet.boxes) lines.push([q(b.label), b.count ? String(b.amount) : b.amount.toFixed(2)].join(","));
  for (const t of sheet.tables) {
    lines.push("", q(t.title), t.columns.map(q).join(","));
    for (const r of t.rows) lines.push(r.cells.map((c) => q(c.replace(/,(?=\d{3})/g, ""))).join(","));
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}
