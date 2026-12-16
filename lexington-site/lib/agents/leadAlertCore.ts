import { budgetIn } from "./leadReplyCore";

// What a new Facebook / Instagram lead's phone alert says (30 Nov 2026, Niko: "if someone gives a high budget it
// should be more clear on the alert that shows on my phone before i click it"). The phone shows the title and the
// first lines without opening anything, so the budget leads the title, and a big budget gets the money bag.
// Pure: no Sanity, no network.

export interface FormAnswer {
  question?: string;
  answer?: string;
}

/** over $300k = top, $150k-300k = high, $90k-150k = mid, less = low. */
export type BudgetLevel = "top" | "high" | "mid" | "low" | "unknown";

const pick = (answers: FormAnswer[] | null | undefined, re: RegExp) =>
  (answers ?? []).find((a) => re.test(a.question ?? ""))?.answer?.trim() ?? "";

/** The answers that matter, from either form's questions (budget, home type or what it's for, when, where). */
export function formAnswersOf(answers: FormAnswer[] | null | undefined) {
  return {
    budget: pick(answers, /budget/i),
    type: pick(answers, /type of home|which type|what type/i),
    purpose: pick(answers, /be for\b|what will/i),
    when: pick(answers, /\bwhen\b/i),
    where: pick(answers, /\bwhere\b/i),
  };
}

const short = (n: number) => (n >= 1_000_000 ? `$${Number((n / 1_000_000).toFixed(1))}m` : `$${Math.round(n / 1000)}k`);

/** "$75,000 to $90,000" -> "$75k–90k"; "Over $300,000" -> "over $300k". Anything else stays as they wrote it. */
export function budgetWords(answer: string): string {
  const b = budgetIn(answer);
  if (b.min && b.max) return `${short(b.min)}–${short(b.max).slice(1)}`;
  if (b.min) return `over ${short(b.min)}`;
  if (b.max) return `up to ${short(b.max)}`;
  return answer.trim();
}

export function budgetLevel(answer: string): BudgetLevel {
  const b = budgetIn(answer);
  const from = b.min ?? (b.max !== undefined ? 0 : undefined);
  if (from === undefined) return "unknown";
  if (from >= 300_000) return "top";
  if (from >= 150_000) return "high";
  if (from >= 90_000) return "mid";
  return "low";
}

const capital = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** "greater accra" -> "Greater Accra"; "usa or canada" -> "USA or Canada". */
const place = (s: string) =>
  s
    .split(/\s+/)
    .map((w) => (/^(usa|uk)$/i.test(w) ? w.toUpperCase() : /^(or|in|of|and)$/i.test(w) ? w.toLowerCase() : capital(w.toLowerCase())))
    .join(" ");

const TEMPERATURE: Record<string, string> = { hot: "HOT", warm: "Warm", cold: "Probably not a buyer" };

export interface LeadAlertInput {
  name: string;
  formAnswers?: FormAnswer[] | null;
  /** The suggested first reply, as the CRM keeps it. */
  reply?: { status?: string; sentVia?: string; temperature?: string; temperatureReason?: string } | null;
  /** What happened to the first WhatsApp, when one was tried this run. */
  whatsapp?: "sent" | "failed" | null;
  /** A budget below every home: emailed the price list and nothing else (lib/agents/leadReply.ts, 14 Dec 2026). */
  priceListOnly?: { emailed?: boolean } | null;
}

/** The alert for one new lead: the title and the lines (the phone shows the title and the first three lines). */
export function leadAlertText(lead: LeadAlertInput): { title: string; lines: string[]; level: BudgetLevel } {
  const name = lead.name.trim() || "Someone";
  const a = formAnswersOf(lead.formAnswers);
  const level = a.budget ? budgetLevel(a.budget) : "unknown";
  const budget = a.budget ? budgetWords(a.budget) : "";
  const title =
    level === "top" || level === "high"
      ? `💰 ${capital(budget)} budget · ${name}`
      : lead.priceListOnly
        ? `Price list only · ${budget || "low budget"} · ${name}`
        : budget
          ? `Facebook lead · ${budget} · ${name}`
          : `Facebook lead · ${name}`;

  const wants = [a.type || a.purpose, a.when, a.where ? place(a.where) : ""].filter(Boolean).map(capital).join(" · ");
  const r = lead.reply;
  const replied = lead.priceListOnly
    ? lead.priceListOnly.emailed
      ? "Budget below every home: emailed the price list, nothing else (no WhatsApp, no follow-ups)."
      : "Budget below every home: the price list email did NOT go out. Send it by hand."
    : r?.status === "sent" && r.sentVia === "auto-email"
      ? "First reply emailed automatically."
      : r?.status === "draft"
        ? "A suggested first reply is ready: read and send it."
        : "";
  const temperature = r?.temperature ? `${TEMPERATURE[r.temperature] ?? r.temperature}${r.temperatureReason ? `: ${r.temperatureReason}` : ""}` : "";
  const whatsapp =
    lead.whatsapp === "sent" ? "First WhatsApp sent." : lead.whatsapp === "failed" ? "The first WhatsApp could NOT be sent: see their record." : "";
  return { title, lines: [wants, replied, temperature, whatsapp].filter(Boolean), level };
}

/**
 * The budget below which a lead form entry gets the price list and nothing else (Niko, 14 Dec 2026: "make a lower budget
 * that skips the messages, like 50k to 70k just sends them the price list. to weed out those that always only click the
 * lowest one"). The form's lowest answer, "$50,000 to $70,000", is below it; "$75,000 to $90,000" is not.
 */
export const PRICE_LIST_ONLY_UNDER = 75_000;

/** Their budget answer when even its top is below PRICE_LIST_ONLY_UNDER ("$50,000 to $70,000", "Under $70,000"), else "". Pure. */
export function priceListOnlyBudget(answers: FormAnswer[] | null | undefined): string {
  const budget = formAnswersOf(answers).budget;
  const top = budget ? budgetIn(budget).max : undefined;
  return top !== undefined && top < PRICE_LIST_ONLY_UNDER ? budget : "";
}
