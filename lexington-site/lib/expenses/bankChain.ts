import type { BankAccountLine, BankMoment, BankSuggest } from "./shared";

// Each bank account, text after text (Niko, 18 Dec 2026: "ultimately what I want is all bank texts to come through
// the app and I can allocate them accordingly, that way soon I can start tracking individual bank accounts and their
// exact balance and do reconciliations"). Every text gives the balance after it, so each one is checked against the
// one before: the balance before, plus what came in or less what went out, is the balance after. When it isn't, texts
// are missing in between (the phone didn't pass one on, or the bank sent none), and the difference says how much.
// Plain functions, no database: lib/expenses/bankAccounts.ts reads the texts, and the tests call these directly.

export interface ChainText {
  direction: "credit" | "debit";
  amount: number;
  balance: number | null;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM:SS as the bank gave it, or "". */
  stamp: string;
  /** HH:MM, or "". */
  time: string;
  /** Not said what it was yet (or still being filed). */
  waiting: boolean;
}

/** Counting again from a balance he started from: texts after this moment, from this balance. */
export interface ChainStart {
  /** "YYYY-MM-DD HH:MM:SS" */
  after: string;
  balance: number;
}

const round = (n: number) => Math.round(n * 100) / 100;
const net = (t: Pick<ChainText, "direction" | "amount">) => (t.direction === "credit" ? t.amount : -t.amount);

/** "YYYY-MM-DD HH:MM:SS", for putting texts in the bank's own order. */
export const momentOf = (t: Pick<ChainText, "date" | "stamp" | "time">) => `${t.date} ${t.stamp || (t.time ? `${t.time}:00` : "00:00:00")}`;
const shown = (moment: string): BankMoment => ({ date: moment.slice(0, 10), time: moment.slice(11) === "00:00:00" ? "" : moment.slice(11, 16) });

type Step = { at: string; balance: number | null; net: number };

/** One account's texts (any order), counted from its start: the bank's balance, the app's, and what's missing. */
export function chainOf(texts: readonly ChainText[], start: ChainStart | null = null): Omit<BankAccountLine, "account" | "siteAccount"> {
  const list = texts.filter((t) => !start || momentOf(t) > start.after).sort((a, b) => momentOf(a).localeCompare(momentOf(b)));
  // A payment and its fee come in the same second with the balance after both: one step.
  const steps: Step[] = [];
  for (const t of list) {
    const last = steps.at(-1);
    if (last && last.at === momentOf(t) && t.balance !== null && last.balance === t.balance) last.net = round(last.net + net(t));
    else steps.push({ at: momentOf(t), balance: t.balance, net: net(t) });
  }

  let opening: number | null = start ? start.balance : null;
  let expected = opening;
  let prev: string | null = start ? start.after : null;
  const missing: BankAccountLine["missing"] = [];
  let bank: BankAccountLine["bank"] = null;
  for (const s of steps) {
    if (expected === null) {
      // The first text with a balance opens the count: the balance before it.
      if (s.balance === null) continue;
      opening = round(s.balance - s.net);
      expected = opening;
    }
    expected = round(expected + s.net);
    if (s.balance !== null) {
      const gap = round(s.balance - expected);
      if (Math.abs(gap) >= 0.01 && prev) missing.push({ after: shown(prev), before: shown(s.at), amount: gap });
      expected = s.balance;
      bank = { ...shown(s.at), balance: s.balance };
    }
    prev = s.at;
  }

  // The count opens at the first text with a balance (or at the start he gave): one before it can't be checked.
  const openAt = start ? null : (steps.find((s) => s.balance !== null)?.at ?? null);
  const counted = start ? list : openAt === null ? [] : list.filter((t) => momentOf(t) >= openAt);
  const waitingTexts = counted.filter((t) => t.waiting);
  const said = counted.filter((t) => !t.waiting).reduce((n, t) => n + net(t), 0);
  const first = counted[0];
  return {
    from: start ? { ...shown(start.after), restarted: true } : first ? { ...shown(momentOf(first)), restarted: false } : null,
    opening,
    bank: bank ?? (start ? { ...shown(start.after), balance: start.balance } : null),
    app: opening === null ? null : round(opening + said),
    waiting: { count: waitingTexts.length, net: round(waitingTexts.reduce((n, t) => n + net(t), 0)) },
    missing,
    texts: counted.length,
  };
}

/** Bank and app agree: nothing waiting, nothing missing. */
export const accountedFor = (a: Pick<BankAccountLine, "waiting" | "missing" | "bank" | "app">) =>
  a.waiting.count === 0 && a.missing.length === 0 && a.bank !== null && a.app !== null && Math.abs(a.bank.balance - a.app) < 0.005;

/**
 * Leo's transfers from his own account come as "ACCOUNT TO ACCOUNT TRANSFER"; the small ones with the same words were
 * Niko topping the account up from another of his own (17 Dec 2026: every one kept as Leo's was well above this, every
 * one he deleted as his own top-up well below).
 */
export const LEO_FROM = 10_000;

/** What a money in most likely was, offered as its first button: never filed without his tap. */
export function suggestCredit(
  c: { narration: string; amount: number },
  siteAccount: boolean,
  named: { buyerId: string; name: string } | null
): BankSuggest | null {
  if (named) return { kind: "buyer", buyerId: named.buyerId, name: named.name };
  if (!siteAccount) return null;
  if (/account\s*to\s*account/i.test(c.narration)) return c.amount >= LEO_FROM ? { kind: "leo" } : { kind: "own" };
  return null;
}
