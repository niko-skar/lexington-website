// The weekly review's facts, and the check its words go through (Niko, 3 Dec 2026: "do another analysis and automate
// it to do it once a week"). The numbers are worked out in code (the Analysis tab's own, lib/analysis/server.ts, and the
// Cash flow tab's outlook) and written out here as plain facts, one per line, for Claude to put into words
// (lib/analysis/weekly.ts). Claude may round them but never work out new ones: every number and date in a point it
// writes is held against the facts, and a point with one that isn't there is dropped. Pure, so it can be tested alone.

import type { CashItem, Forecast } from "@/lib/cashflow/shared";

import type { Review, ReviewPoint, ReviewSnapshot } from "./review";
import { countIn, MATERIALS, PRICE_KEYS, type AnalysisData, type MaterialRow } from "./shared";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const plusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** "1,234,567" (no pesewas from 1,000 up), "12.5". */
const fmt = (n: number, d = 2) => Math.abs(n).toLocaleString("en-GB", { maximumFractionDigits: Math.abs(n) >= 1000 ? 0 : d });
const UNITS: Record<string, [string, string]> = {
  pcs: ["piece", "pieces"],
  bags: ["bag", "bags"],
  tons: ["ton", "tons"],
  rolls: ["roll", "rolls"],
  boxes: ["box", "boxes"],
  "truck loads": ["truck load", "truck loads"],
  "m³": ["m³", "m³"],
};
const unitWord = (unit: string, n: number) => UNITS[unit]?.[n === 1 ? 0 : 1] ?? unit;

/** The main numbers, kept with a review so the next one can say what changed (lib/analysis/review.ts). */
export function snapshotOf(data: AnalysisData, forecast: Forecast | null): ReviewSnapshot {
  const main = new Set<string>([...PRICE_KEYS, "blocks"]);
  return {
    spent: data.spent,
    groups: Object.fromEntries(data.groups.map((g) => [g.name, g.amount])),
    materials: Object.fromEntries(data.materials.filter((m) => main.has(m.key)).map((m) => [m.key, m.count])),
    prices: Object.fromEntries(data.prices.map((p) => [p.key, p.last])),
    cashNow: forecast?.now ?? null,
    short: forecast?.short ?? null,
  };
}

export interface ReviewFacts {
  /** The facts as Claude reads them. */
  text: string;
  /** Every number in them (as written, without its sign), for the check. */
  numbers: number[];
  /** Every day in them (YYYY-MM-DD). */
  days: string[];
}

/** Writes the facts, and keeps each number and day it writes. */
class Facts {
  private lines: string[] = [];
  readonly numbers = new Set<number>();
  readonly days = new Set<string>();
  constructor(private today: string) {}
  /** GH₵ 1,234,567. */
  money(n: number) {
    this.numbers.add(round(Math.abs(n)));
    return `GH₵ ${fmt(n)}`;
  }
  num(n: number, d = 2) {
    this.numbers.add(round(Math.abs(n), d));
    return fmt(n, d);
  }
  /** 35.2% of `of`. */
  share(n: number, of: number) {
    return `${this.num(of ? (n / of) * 100 : 0, 1)}%`;
  }
  /** +14.4%, -3%. */
  change(pct: number) {
    return `${pct > 0 ? "+" : pct < 0 ? "-" : ""}${this.num(pct, 1)}%`;
  }
  /** 9 December 2026; with the weekday for days near today. */
  day(iso: string, weekday = false) {
    this.days.add(iso);
    const [y, m, d] = iso.split("-").map(Number);
    this.numbers.add(y);
    const near = Math.abs(Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${this.today}T00:00:00Z`)) <= 60 * 86_400_000;
    return `${weekday && near ? `${WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ` : ""}${d} ${MONTHS[m - 1]} ${y}`;
  }
  month(ym: string) {
    const [y, m] = ym.split("-").map(Number);
    this.numbers.add(y);
    return `${MONTHS[m - 1]} ${y}`;
  }
  /** Numbers that are names, not amounts (an entry's number in QuickBooks, a supplier's invoice). */
  name(s: string) {
    for (const x of s.match(/\d+/g) ?? []) this.numbers.add(Number(x));
    return s;
  }
  line(s = "") {
    this.lines.push(s);
  }
  done(): ReviewFacts {
    return { text: this.lines.join("\n").trim(), numbers: [...this.numbers].sort((a, b) => a - b), days: [...this.days].sort() };
  }
}

/** Material words quoted from the books ("2x4", "10mm", "C35") carry digits of their own: they count as names. */
const quote = (f: Facts, s: string) => {
  f.name(s);
  return `"${s.replace(/\s+/g, " ").trim()}"`;
};

/**
 * The facts the weekly review is written from: what's been spent and on what, month by month and week by week, the
 * money coming and going in the Cash flow tab's outlook, wages and Leo's money, prices, materials counted, what looks
 * wrong in the books, and what changed since the last review (its own words included, so it isn't repeated).
 */
export function reviewFacts(data: AnalysisData, forecast: Forecast | null, previous: Review | null): ReviewFacts {
  const f = new Facts(data.today);
  const total = data.spent;

  f.line(`Today: ${f.day(data.today, true)} (Ghana).`);
  if (data.fetchedAt) {
    const read = data.fetchedAt.slice(0, 10);
    f.line(
      data.connected
        ? `The books: QuickBooks as read on ${f.day(read)} (connected), and the site app's own entries not in QuickBooks yet.`
        : `The books: QuickBooks ISN'T connected; its transactions are as last read on ${f.day(read)}, with the site app's own entries not in QuickBooks yet.`
    );
  }

  /* ---------- the last review ---------- */
  if (previous) {
    f.line();
    f.line(`THE LAST REVIEW, written on ${f.day(previous.date)} (don't repeat it; say what changed since):`);
    for (const p of previous.points) {
      f.line(`- ${p.title}: ${p.text}`);
      for (const n of numbersIn(`${p.title} ${p.text}`)) f.numbers.add(n);
      for (const d of daysIn(`${p.title} ${p.text}`, previous.date)) f.days.add(d);
    }
    const s = previous.snapshot;
    if (s) {
      f.line();
      f.line(`SINCE THE LAST REVIEW (${f.day(previous.date)}):`);
      f.line(`- Spent: ${f.money(s.spent)} then, ${f.money(total)} now: ${f.money(total - s.spent)} ${total >= s.spent ? "more" : "less"}.`);
      const grew = data.groups
        .map((g) => ({ name: g.name, then: s.groups[g.name] ?? 0, now: g.amount }))
        .filter((g) => Math.abs(g.now - g.then) >= 1)
        .sort((a, b) => b.now - b.then - (a.now - a.then));
      if (grew.length) f.line(`- By group, the change since then: ${grew.map((g) => `${g.name} ${g.now >= g.then ? "+" : "-"}${f.money(g.now - g.then)}`).join("; ")}.`);
      const counted = data.materials
        .filter((m) => m.key in s.materials && Math.abs(m.count - s.materials[m.key]) >= 0.01)
        .map((m) => `${m.name} ${f.num(s.materials[m.key])} then, ${f.num(m.count)} ${unitWord(m.unit, m.count)} now (${m.count >= s.materials[m.key] ? "+" : "-"}${f.num(m.count - s.materials[m.key])})`);
      if (counted.length) f.line(`- Materials counted: ${counted.join("; ")}.`);
      const priced = data.prices
        .filter((p) => p.key in s.prices && Math.abs(p.last - s.prices[p.key]) >= 0.01)
        .map((p) => `${p.name} ${f.money(s.prices[p.key])} then, ${f.money(p.last)} now (${f.change(round(((p.last - s.prices[p.key]) / s.prices[p.key]) * 100, 1))})`);
      if (priced.length) f.line(`- Prices on the last buys: ${priced.join("; ")}.`);
      if (s.cashNow !== null && forecast?.now != null) f.line(`- The Cash flow tab's money now: ${f.money(s.cashNow)} then, ${f.money(forecast.now)} now.`);
      if (s.short || forecast?.short)
        f.line(
          `- The first day the money goes below nothing: ${s.short ? `${f.day(s.short.date)} (short by ${f.money(s.short.amount)})` : "none"} then, ${forecast?.short ? `${f.day(forecast.short.date)} (short by ${f.money(forecast.short.amount)})` : "none"} now.`
        );
    }
  }

  /* ---------- spent so far ---------- */
  f.line();
  f.line("SPENT SO FAR (QuickBooks and the app together; a supplier's bill counts when it's dated, paid or not)");
  f.line(`- ${f.money(total)} from ${data.first ? `${f.day(data.first)} (the first works)` : "the start"} to ${f.day(data.today)}.`);
  f.line(`- By group, biggest first, with its share of everything: ${data.groups.map((g) => `${g.name} ${f.money(g.amount)} (${f.share(g.amount, total)})`).join("; ")}.`);
  const top = data.groups.slice(0, 3);
  if (top.length === 3) {
    const sum = round(top.reduce((n, g) => n + g.amount, 0));
    f.line(`- The three biggest together (${top.map((g) => g.name).join(", ")}): ${f.money(sum)} (${f.share(sum, total)}).`);
  }
  f.line(`- By floor or stage: ${data.floors.map((x) => `${x.name} ${f.money(x.amount)} (${f.share(x.amount, total)})`).join("; ")}.`);

  /* ---------- months ---------- */
  const thisMonth = data.today.slice(0, 7);
  const full = data.months.filter((m) => m.month < thisMonth);
  const recent = full.slice(-6);
  f.line();
  f.line("MONTH BY MONTH (in brackets: of which steel and concrete, the big buys of a floor)");
  for (const m of recent) f.line(`- ${f.month(m.month)}: ${f.money(m.amount)} (${f.money(m.big)}, ${f.share(m.big, m.amount)})`);
  const current = data.months.find((m) => m.month === thisMonth);
  if (current) f.line(`- ${f.month(current.month)} so far (to ${f.day(data.today)}): ${f.money(current.amount)} (${f.money(current.big)})`);
  if (recent.length >= 2) {
    const avg = round(recent.reduce((n, m) => n + m.amount, 0) / recent.length);
    const most = recent.reduce((a, b) => (b.amount > a.amount ? b : a));
    const least = recent.reduce((a, b) => (b.amount < a.amount ? b : a));
    f.line(
      `- The last ${f.num(recent.length)} full months (${f.month(recent[0].month)} to ${f.month(recent[recent.length - 1].month)}) averaged ${f.money(avg)} a month; the most was ${f.month(most.month)} (${f.money(most.amount)}), the least ${f.month(least.month)} (${f.money(least.amount)}).`
    );
  }

  /* ---------- weeks ---------- */
  if (data.since && data.weeks.length) {
    f.line();
    f.line(`WEEK BY WEEK since the app's money records began on ${f.day(data.since.from)} (Monday to Sunday: costs, of which steel and concrete; money in, from Leo and from buyers)`);
    for (const w of data.weeks.slice(-6)) {
      const end = plusDays(w.start, 6);
      const label = end < data.today ? `Week of ${f.day(w.start)}` : `This week so far (from ${f.day(w.start)})`;
      f.line(`- ${label}: costs ${f.money(w.spent)} (steel and concrete ${f.money(w.big)}); in ${f.money(w.in)} (Leo ${f.money(w.leo)}, buyers ${f.money(w.buyers)})`);
    }
    const s = data.since;
    const gap = round(s.spent - s.in);
    f.line(
      `- In all since ${f.day(s.from)}: costs ${f.money(s.spent)}; money in ${f.money(s.in)} (Leo ${f.money(s.leo)}, buyers ${f.money(s.buyers)}). ${gap >= 0 ? `The costs were ${f.money(gap)} more than the money in.` : `The money in was ${f.money(-gap)} more than the costs.`}`
    );
  }

  /* ---------- wages and Leo ---------- */
  if (forecast) {
    f.line();
    f.line("WAGES AND LEO (as the Cash flow tab counts them)");
    const wages = [...forecast.wages.used].sort((a, b) => a.week.localeCompare(b.week));
    if (wages.length) f.line(`- Wages paid for the last ${f.num(wages.length)} pay weeks, oldest first: ${wages.map((w) => `week of ${f.day(w.week)} ${f.money(w.paid)}`).join("; ")}.`);
    if (forecast.wages.weekly !== null)
      f.line(
        `- Wages counted ahead: ${f.money(forecast.wages.weekly)} a week, each Saturday (${forecast.wages.typed ? "typed in the Cash flow tab" : `the average of those ${f.num(wages.length)} paydays`}).`
      );
    const leo = [...forecast.leo.used].sort((a, b) => a.week.localeCompare(b.week));
    if (forecast.leo.weekly !== null)
      f.line(`- Leo's money counted ahead: ${f.money(forecast.leo.weekly)} a week, each ${WEEKDAYS[forecast.leo.day] ?? "week"} (${forecast.leo.typed ? "typed in the Cash flow tab" : "his last weeks' average"}).`);
    if (leo.length)
      f.line(
        `- What came from Leo the last ${f.num(leo.length)} weeks, oldest first: ${leo.map((w) => `week of ${f.day(w.week)} ${f.money(w.paid)}`).join("; ")}${forecast.leo.average !== null ? `; ${f.money(forecast.leo.average)} a week on average` : ""}.`
      );
    if (forecast.leo.weekly !== null && forecast.wages.weekly !== null) {
      const left = round(forecast.leo.weekly - forecast.wages.weekly);
      f.line(`- Leo's weekly money less the weekly wages: ${f.money(left)} a week ${left >= 0 ? "left for everything else" : "short"}.`);
    }
  }

  /* ---------- cash ---------- */
  if (forecast) {
    f.line();
    f.line("CASH (the Cash flow tab's outlook)");
    if (forecast.now === null) f.line("- The money now has never been typed in the Cash flow tab, so it can't say when the money runs short.");
    else
      f.line(
        `- Money now: ${f.money(forecast.now)} (the bank and cash${data.cash?.typedAt ? ` typed on ${f.day(data.cash.typedAt.slice(0, 10))}` : ""}, moved by each entry since).`
      );
    const items = forecast.weeks.flatMap((w) => w.items);
    const big = items.filter((i) => i.kind !== "wages" && i.kind !== "leo");
    if (big.length) {
      f.line("- Coming, in date order (in brackets: the money after it, counting the weekly wages and Leo's money too):");
      for (const i of big) f.line(`  - ${itemLine(f, i)}`);
    }
    f.line(
      `- Each week also: ${forecast.leo.weekly !== null ? `Leo ${f.money(forecast.leo.weekly)} in` : "nothing counted from Leo"}, ${forecast.wages.weekly !== null ? `wages ${f.money(forecast.wages.weekly)} out` : "no wages counted"}.`
    );
    const late = items.filter((i) => i.late);
    if (late.length) f.line(`- Late (due before today, counted today): ${late.map((i) => `${i.what} ${f.money(i.amount)} (due ${f.day(i.late!)})`).join("; ")}.`);
    if (forecast.now !== null) {
      f.line(forecast.short ? `- It first goes below nothing on ${f.day(forecast.short.date, true)}, by ${f.money(forecast.short.amount)}.` : "- It doesn't go below nothing in the weeks shown.");
      if (forecast.lowest)
        f.line(`- The lowest it gets: ${forecast.lowest.amount < 0 ? `${f.money(forecast.lowest.amount)} below nothing` : f.money(forecast.lowest.amount)}, on ${f.day(forecast.lowest.date, true)}.`);
      const last = forecast.weeks[forecast.weeks.length - 1];
      if (last?.close != null) f.line(`- At the end of the weeks shown (${f.day(last.end)}): ${last.close < 0 ? `${f.money(last.close)} below nothing` : f.money(last.close)}.`);
      if (forecast.noIn.end !== null)
        f.line(
          `- If no money at all came in (not Leo's, not the buyers'): ${forecast.noIn.short ? `below nothing from ${f.day(forecast.noIn.short.date)}` : "never below nothing"}, and ${forecast.noIn.end < 0 ? `${f.money(forecast.noIn.end)} short` : `${f.money(forecast.noIn.end)} left`} by ${last ? f.day(last.end) : "the end"}.`
        );
    }
    f.line(`- Over the weeks shown: ${f.money(forecast.totals.out)} out, ${f.money(forecast.totals.in)} in.`);
    if (forecast.later.count)
      f.line(`- After those weeks: ${f.money(forecast.later.in)} more to come in and ${f.money(forecast.later.out)} to go out (${f.num(forecast.later.count)} bills, orders or plans).`);
    if (forecast.rate !== null) f.line(`- Plans in dollars are counted at ${f.money(forecast.rate)} to the dollar.`);
  }

  /* ---------- prices ---------- */
  if (data.prices.length) {
    f.line();
    f.line("PRICES A UNIT (the first 3 buys with a count against the last 3; each date is the newest of its three)");
    for (const p of data.prices)
      f.line(`- ${p.name}: ${f.money(p.first)} a ${unitWord(p.unit, 1)} (${f.day(p.firstDate)}) to ${f.money(p.last)} (${f.day(p.lastDate)}), ${f.change(p.change)}.`);
  }

  /* ---------- materials ---------- */
  const shown = data.materials.filter((m) => m.money > 0).slice(0, 12);
  if (shown.length) {
    f.line();
    f.line('MATERIALS COUNTED (from what was typed in the app or written in QuickBooks; "no count": money on buys with no number written, and about how many that is at the average price)');
    for (const m of shown) f.line(`- ${materialLine(f, m)}`);
  }

  /* ---------- worth checking ---------- */
  f.line();
  f.line("WORTH CHECKING IN THE BOOKS");
  for (const d of data.doubles)
    f.line(
      `- Maybe in twice: ${d.a.supplier || d.b.supplier || "a supplier"} ${f.money(d.amount)}: a bill (${briefName(f, d.a.entry, d.a.ref)}, ${f.day(d.a.date)}, ${quote(f, d.a.text)}) and an expense (${briefName(f, d.b.entry, d.b.ref)}, ${f.day(d.b.date)}, ${quote(f, d.b.text)}). If the expense paid the bill, it's counted twice.`
    );
  for (const o of oddCounts(data.materials))
    f.line(
      `- A count that looks typed wrong: ${o.ref ? `${f.name(o.ref)} ` : ""}${o.supplier || "a supplier"}, ${f.day(o.date)}, ${f.money(o.paid)}, ${quote(f, o.text)}: counted as ${f.num(o.count, 3)} ${unitWord(o.unit, o.count)}, which is ${f.money(o.each)} a ${unitWord(o.unit, 1)} against the usual ${f.money(o.usual)}${o.said !== null ? `; its words say ${f.num(o.said, 3)} ${unitWord(o.unit, o.said)}` : ""}.`
    );
  for (const g of data.gaps) f.line(`- Nothing recorded at all from ${f.day(plusDays(g.from, 1))} to ${f.day(plusDays(g.to, -1))} (${f.num(g.days)} days).`);
  const unsorted = data.groups.find((g) => g.name === "Not sorted");
  if (unsorted) f.line(`- Not sorted into a group: ${f.money(unsorted.amount)}.`);
  if (!data.doubles.length && !data.gaps.length) f.line("- Nothing looks in twice, and no stretch of 14 days or more has nothing recorded.");

  return f.done();
}

function itemLine(f: Facts, i: CashItem): string {
  const ref = i.ref ? ` (${f.name(i.ref)})` : "";
  const when = i.noDate ? `${f.day(i.date, true)} (no due date: counted now)` : f.day(i.date, true);
  const after = i.after === null ? "" : ` [${i.after < 0 ? `${f.money(i.after)} below nothing` : f.money(i.after)}]`;
  return `${when}: ${i.direction === "in" ? "in" : "out"} ${f.money(i.amount)}, ${f.name(i.what)}${ref}${after}`;
}

function materialLine(f: Facts, m: MaterialRow): string {
  const parts = [`${m.name}: ${f.num(m.count)} ${unitWord(m.unit, m.count)}, ${f.money(m.money)} in all`];
  if (m.price !== null) parts.push(`average ${f.money(m.price)} a ${unitWord(m.unit, 1)}`);
  if (m.unknownMoney > 0) {
    const biggest = m.buys.filter((b) => b.count === null && b.amount > 0).sort((a, b) => b.amount - a.amount)[0];
    parts.push(
      `no count on ${f.money(m.unknownMoney)}${m.estimate !== null ? ` (about ${f.num(m.estimate, 1)} ${unitWord(m.unit, m.estimate)} more)` : ""}${biggest ? `, the biggest ${biggest.supplier || "a buy"} ${f.money(biggest.amount)} on ${f.day(biggest.date)}` : ""}`
    );
  }
  return parts.join("; ");
}

function briefName(f: Facts, entry: string, ref: string | null): string {
  const [source, type, id] = entry.split(":");
  const kind = source === "qbo" ? `QuickBooks ${type === "Bill" ? "bill" : type === "VendorCredit" ? "credit" : "expense"} no. ${f.name(id)}` : "the app's own entry";
  return ref ? `${kind}, ref ${f.name(ref)}` : kind;
}

/** A buy whose price a unit is far off the material's usual: a count typed wrong (0.05 tons typed for a half ton). */
export function oddCounts(materials: readonly MaterialRow[]) {
  const out: { ref: string | null; supplier: string; date: string; text: string; count: number; said: number | null; unit: string; paid: number; each: number; usual: number }[] = [];
  for (const m of materials) {
    const material = MATERIALS.find((x) => x.key === m.key);
    if (!material || !(PRICE_KEYS as readonly string[]).includes(m.key) || !m.price) continue;
    for (const b of m.buys) {
      if (!b.count || b.count <= 0 || b.partOf || b.with.length || b.amount <= 0) continue;
      // With the payments that went with it: one counted with it, and the rest of the price paid within three weeks
      // ("Final payment": counted none of its own).
      const rest = m.buys.filter(
        (x) => x !== b && (x.partOf === b.entry || (x.count === 0 && x.supplier === b.supplier && Math.abs(Date.parse(x.date) - Date.parse(b.date)) <= 21 * 86_400_000))
      );
      const paid = round(b.amount + rest.reduce((n, x) => n + x.amount, 0));
      const each = round(paid / b.count);
      if (each <= m.price * 2.5 && each >= m.price * 0.4) continue;
      // What its own words say, when they say something else ("Half ton of 10mm steel": 0.5).
      const said = countIn(b.text, material, b.amount);
      out.push({ ref: b.ref, supplier: b.supplier, date: b.date, text: b.text, count: b.count, said: said !== null && said !== b.count ? said : null, unit: m.unit, paid, each, usual: m.price });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
}

/* ---------- the check ---------- */

const MONTH_RE = String.raw`(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)`;
const monthOf = (word: string) => MONTHS.findIndex((m) => m.slice(0, 3).toLowerCase() === word.slice(0, 3).toLowerCase()) + 1;
const DAY_MONTH = new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH_RE}\b(?:,?\s+(20\d\d))?`, "gi");
const MONTH_DAY = new RegExp(String.raw`\b${MONTH_RE}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s+(20\d\d))?`, "gi");
const THE_DAY = /\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/gi;
/** Numbers that are names, not amounts: floors, sizes, grades, entry numbers. */
const NAMES = [/\b\d+(?:st|nd|rd|th)\b(?=[^.;:]{0,25}?\bfloors?\b)/gi, /\b2\s?(?:x|×)\s?4\b/gi, /\b0\s?-\s?40\b/g, /\b\d+(?:\.\d+)?\s?mm\b/gi, /\bC\d{2}\b/g, /\b42\.5\s?[rR]\b/g];
const NUMBER = /(GH₵|GHS|US\$|\$)?\s?[-−]?\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s?(million|bn|M|k)(?![A-Za-z]))?(\s?%)?/g;

const REF = /\b[A-Z]{2,5}-\d{2,6}\b/g;
/** A text without the numbers that are names (floors, sizes, grades) and without app and QuickBooks references. */
function withoutNames(text: string): string {
  let t = text;
  for (const re of NAMES) t = t.replace(re, " ");
  return t.replace(REF, " ");
}

/** The days a text names ("9 December", "December 9"), as YYYY-MM-DD (the year from `near` when it isn't written). */
function datesIn(text: string, near: string): { raw: string; day: string }[] {
  const out: { raw: string; day: string }[] = [];
  const year = Number(near.slice(0, 4));
  const pad = (n: number | string) => String(n).padStart(2, "0");
  for (const m of text.matchAll(DAY_MONTH)) out.push({ raw: m[0], day: `${m[3] ?? year}-${pad(monthOf(m[2]))}-${pad(m[1])}` });
  for (const m of text.matchAll(MONTH_DAY)) out.push({ raw: m[0], day: `${m[3] ?? year}-${pad(monthOf(m[1]))}-${pad(m[2])}` });
  return out;
}
const daysIn = (text: string, near: string) => datesIn(withoutNames(text), near).map((d) => d.day);

interface Written {
  raw: string;
  value: number;
  /** How far off it may be and still be the same number rounded. */
  slack: number;
  /** A bare small count ("3 weeks"): not checked. */
  small: boolean;
}

/** The numbers a text writes, without dates and names. */
function written(text: string): Written[] {
  const t = withoutNames(text).replace(DAY_MONTH, " ").replace(MONTH_DAY, " ").replace(THE_DAY, " ");
  const out: Written[] = [];
  for (const m of t.matchAll(NUMBER)) {
    const [raw, currency, whole, decimals, suffix, percent] = m;
    const mult = suffix === "million" || suffix === "M" ? 1e6 : suffix === "bn" ? 1e9 : suffix === "k" ? 1e3 : 1;
    const digits = whole.replace(/,/g, "");
    const value = Number(`${digits}${decimals ? `.${decimals}` : ""}`) * mult;
    // Rounded as written: the last digit written (or the last non-zero one of a whole number: 130,000 for 129,850),
    // but never more than 2.5% of it.
    const zeros = decimals ? 0 : (digits.match(/0+$/)?.[0].length ?? 0);
    const step = decimals ? 10 ** -decimals.length : 10 ** Math.min(zeros, digits.length - 1);
    const slack = Math.max(0.005, Math.min(0.5 * step * mult, Math.max(0.5, value * 0.025)));
    out.push({ raw: raw.trim(), value, slack, small: !currency && !suffix && !percent && !decimals && value <= 10 });
  }
  return out;
}

/** The numbers in a text (for the last review's words, which the new one may quote). */
export function numbersIn(text: string): number[] {
  return written(text).map((w) => w.value);
}

/**
 * What in a point isn't in the facts: each number (rounding allowed: 1.23M, 1.2M or 1,234,567 for 1,234,567; 35% for
 * 35.2%), each day ("9 December", "the 11th") and each reference (EXP-0042). Empty: the point can be shown.
 */
export function checkPoint(point: ReviewPoint, facts: ReviewFacts, today: string): string[] {
  const text = `${point.title}. ${point.text}`;
  const plain = withoutNames(text);
  const problems: string[] = [];
  // A day is known by its day and month (the year is often left out).
  const known = new Set(facts.days.map((d) => d.slice(5)));
  const knownDays = new Set(facts.days.map((d) => Number(d.slice(8))));
  for (const d of datesIn(plain, today)) if (!known.has(d.day.slice(5))) problems.push(d.raw);
  for (const m of plain.matchAll(THE_DAY)) if (!knownDays.has(Number(m[1]))) problems.push(m[0]);
  for (const ref of text.match(REF) ?? []) if (!facts.text.includes(ref)) problems.push(ref);
  for (const w of written(text)) {
    if (w.small) continue;
    if (!facts.numbers.some((n) => Math.abs(n - w.value) <= w.slack + 1e-9)) problems.push(w.raw);
  }
  return problems;
}

/** The points that pass, and the ones dropped with what wasn't in the facts. */
export function checkReview(points: readonly ReviewPoint[], facts: ReviewFacts, today: string) {
  const kept: ReviewPoint[] = [];
  const dropped: { point: ReviewPoint; problems: string[] }[] = [];
  for (const point of points) {
    const problems = checkPoint(point, facts, today);
    if (problems.length) dropped.push({ point, problems });
    else kept.push(point);
  }
  return { kept, dropped };
}
