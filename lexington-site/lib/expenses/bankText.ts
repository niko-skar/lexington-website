import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { after } from "next/server";

import { notifyOwner } from "@/lib/alerts/notify";
import { buyerNamedIn, buyerPaymentFor } from "@/lib/buyers/payments";
import { BUYER_MARK } from "@/lib/buyers/shared";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { BANK_TEXT_PREFIX, BANK_TEXT_SETTINGS_ID, EXPENSE_PREFIX } from "@/lib/site/ids";
import { suggestCredit } from "./bankChain";
import { receiveDebit } from "./bankDebit";
import { BANK_ME, clip, readBankText, tidyAccount, whenText, type BankText } from "./bankParse";
import { tellAboutCredit } from "./bankWaiting";
import { createExpense } from "./server";
import { money, todayISO, type BankNote } from "./shared";

// Money in from the bank's own text messages. Leo pays the site's money into Niko's own account (the company has no
// bank account yet), and each transfer used to be typed by hand a few minutes after the bank's text.
//
// His iPhone passes on every text from the bank (a Shortcuts automation: Message contains "Acct Num" -> Get Contents
// of URL, a POST to the private link below; it said "Credit Alert" until the debits came in, 30 Oct 2026). The texts
// read as in lib/expenses/bankParse.ts. A text counts once however often it arrives.
//
// From 28 Oct 2026 a credit on his account went straight into the books as money from Leo ("every Credit Alert text on
// my account goes straight in as money from Leo and on to QuickBooks. Alert me so I can change any that weren't from
// Leo"). From 18 Dec 2026 every text waits for him instead, money in like money out ("ultimately what I want is all bank
// texts to come through the app and I can allocate them accordingly, that way soon I can start tracking individual
// bank accounts and their exact balance and do reconciliations"): lib/expenses/bankWaiting.ts. Only what he said
// already goes in by itself: a buyer's payment he logged, or an entry he typed (same day, same amount). Money out:
// lib/expenses/bankDebit.ts (the bank's fees still file themselves). Each account's balance: bankAccounts.ts.

export type BankTextResult = "added" | "matched" | "already" | "other-account" | "not-credit" | "unreadable" | "pending" | "fee" | "buyer";

interface LastText {
  receivedAt: string;
  result: BankTextResult | "failed";
  ref: string | null;
  amount: number | null;
}

interface Settings {
  /** Bumped by "Make a new link": the old link stops working. */
  keyVersion?: number;
  /** The account Leo pays into: its texts buzz the phone and its fees file themselves (texts on any account wait in the app). */
  accounts?: string[];
  last?: LastText;
}

export interface BankTextStatus {
  link: string;
  accounts: string[];
  last: LastText | null;
}

/* ---------- the private link ---------- */

async function loadSettings(): Promise<Settings> {
  return (await getBuyersClient().fetch<Settings | null>(`*[_id == $id][0]{ keyVersion, accounts, last }`, { id: BANK_TEXT_SETTINGS_ID })) ?? {};
}

async function saveSettings(set: Partial<Settings>): Promise<void> {
  const client = getBuyersClient();
  await client.createIfNotExists({ _id: BANK_TEXT_SETTINGS_ID, _type: "bankTextSettings" });
  await client.patch(BANK_TEXT_SETTINGS_ID).set(set).commit();
}

/** The link's secret part: made from the website's own secret, so it is never stored anywhere. */
function linkKey(version: number): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("Missing AUTH_SECRET -- needed for the bank-text link.");
  return createHmac("sha256", secret).update(`lexington-bank-text:${BANK_TEXT_SETTINGS_ID}:v${version}`).digest("base64url").slice(0, 32);
}

export async function bankLinkOk(given: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{32}$/.test(given)) return false;
  const want = linkKey((await loadSettings()).keyVersion ?? 1);
  return timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

function status(s: Settings, origin: string): BankTextStatus {
  return { link: `${origin}/api/bank-text/${linkKey(s.keyVersion ?? 1)}`, accounts: s.accounts ?? [], last: s.last ?? null };
}

export async function bankTextStatus(origin: string): Promise<BankTextStatus> {
  return status(await loadSettings(), origin);
}

/** "Make a new link": the old one stops working at once. */
export async function newBankLink(origin: string): Promise<BankTextStatus> {
  const s = await loadSettings();
  const keyVersion = (s.keyVersion ?? 1) + 1;
  await saveSettings({ keyVersion });
  return status({ ...s, keyVersion }, origin);
}

/* ---------- a text arrives ---------- */

export interface BankTextOutcome {
  result: BankTextResult;
  ref: string | null;
  expenseId: string | null;
  /** New entries (money in, a bank fee): the Google Sheet and QuickBooks still have to take them. */
  filed: string[];
}

const outcome = (result: BankTextResult, ref: string | null = null, expenseId: string | null = null, filed: string[] = []): BankTextOutcome => ({ result, ref, expenseId, filed });

function inWindow(date: string): boolean {
  const from = new Date();
  from.setUTCDate(from.getUTCDate() - 45);
  const to = new Date();
  to.setUTCDate(to.getUTCDate() + 1);
  return date >= todayISO(from) && date <= todayISO(to);
}

/** A money in typed already for the same day and amount, not yet tied to a text (Leo's first). */
async function typedTwin(c: BankText): Promise<{ id: string; ref: string | null } | null> {
  const rows = await getBuyersClient().fetch<Array<{ id: string; ref: string | null; supplier: string | null }>>(
    `*[_type == "siteExpense" && string::startsWith(_id, $prefix) && kind == "inflow" && date == $date && amount > $low && amount < $high && !defined(bank)] | order(createdAt asc){ "id": _id, ref, supplier }`,
    { prefix: EXPENSE_PREFIX, date: c.date, low: c.amount - 0.005, high: c.amount + 0.005 }
  );
  return rows.find((r) => /\bleo\b/i.test(r.supplier ?? "")) ?? rows[0] ?? null;
}

/**
 * One text from the bank, as the iPhone passed it on. A dry run says what would happen and
 * changes nothing (for checking the link).
 */
export async function receiveBankText(raw: string, { dryRun = false } = {}): Promise<BankTextOutcome> {
  const text = raw.slice(0, 2000);
  const receivedAt = new Date().toISOString();
  const remember = async (last: Omit<LastText, "receivedAt">) => {
    if (!dryRun) await saveSettings({ last: { receivedAt, ...last } }).catch(() => {});
  };

  // Only the bank's credit and debit texts are meant to come (the automation picks them); anything else is dropped unread.
  if (!/\b(credit|debit)\s*alert/i.test(text)) {
    await remember({ result: "not-credit", ref: null, amount: null });
    return outcome("not-credit");
  }
  const c = readBankText(text);
  if (!c || !inWindow(c.date)) {
    if (!dryRun) {
      await remember({ result: "unreadable", ref: null, amount: c?.amount ?? null });
      await notifyOwner({
        kind: "bank",
        title: "A bank text couldn't be read",
        lines: [
          c ? `Its date (${whenText(c)} ${c.date.slice(0, 4)}) is too far off, so nothing was added.` : "Your iPhone passed on a bank text the app couldn't read, so nothing was added.",
          "If it was money in or out for the site, add it by hand:",
          `• ${clip(text.replace(/\s+/g, " ").trim(), 300)}`,
        ],
        links: [{ label: "Open the expenses", url: "/todo/expenses" }],
        urgent: true,
      });
    }
    return outcome("unreadable");
  }

  const settings = await loadSettings();
  const accounts = (settings.accounts ?? []).map(tidyAccount);

  if (c.direction === "debit") {
    try {
      const d = await receiveDebit(c, text, { siteAccount: accounts.length === 0 || accounts.includes(c.account), dryRun });
      if (d.result !== "already") await remember({ result: d.result, ref: d.ref, amount: c.amount });
      return outcome(d.result, d.ref, d.expenseId, d.filed);
    } catch (error) {
      await remember({ result: "failed", ref: null, amount: c.amount });
      await notifyOwner({
        kind: "bank",
        title: "A bank text couldn't be added",
        lines: [`${money(c.amount)} out on ${whenText(c)}: something went wrong on our side, so it isn't in the expenses. Add it by hand.`],
        links: [{ label: "Open the expenses", url: "/todo/expenses" }],
        urgent: true,
      });
      throw error;
    }
  }

  // No account set yet: the first text's account becomes the one (the live site has Leo's set).
  const ours = accounts.length === 0 || accounts.includes(c.account);
  const textId = BANK_TEXT_PREFIX + createHash("sha256").update([c.account, c.date, c.time, c.amount, c.balance ?? ""].join("|")).digest("hex").slice(0, 12);
  const client = getBuyersClient();

  if (dryRun) {
    if (await client.fetch<boolean>(`defined(*[_id == $id][0]._id)`, { id: textId })) return outcome("already");
    const twin = await typedTwin(c);
    return twin ? outcome("matched", twin.ref, twin.id) : outcome("pending");
  }

  // Claim the text first: the same text sent twice (or two at once) is counted once. "flow": it waits for him and
  // counts in its account's balance (lib/expenses/bankWaiting.ts, bankAccounts.ts).
  try {
    await client.create({ _id: textId, _type: "bankText", receivedAt, ...c, text: clip(text, 600), result: "working", flow: "allocate" });
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 409) return outcome("already");
    throw error;
  }

  try {
    if (accounts.length === 0) await saveSettings({ accounts: [c.account] });

    const note: BankNote = { at: `${c.date}${c.time ? ` ${c.time}` : ""}`, account: c.account, balance: c.balance, matched: false };
    const said = c.narration ? `: ${c.narration.charAt(0)}${c.narration.slice(1).toLowerCase()}` : "";

    // A buyer's payment in cedis logged for this day and amount (lib/buyers): he said already what it is. The text is
    // that payment, and it goes into the books as theirs (Customer Deposits, lib/quickbooks/feed.ts).
    const fromBuyer = await buyerPaymentFor(c.date, c.amount);
    if (fromBuyer) {
      const expense = await createExpense(
        BANK_ME,
        { kind: "inflow", forWho: "Site", date: c.date, amount: c.amount, method: "Bank transfer", supplier: `${fromBuyer.name} ${BUYER_MARK}`, description: `From the bank's text${c.time ? ` (${c.time})` : ""}${said}` },
        { bank: note, buyerPayment: { buyerId: fromBuyer.buyerId, key: fromBuyer.key } }
      );
      await client.patch(textId).set({ result: "buyer", buyerId: fromBuyer.buyerId, buyerPaymentKey: fromBuyer.key, expenseId: expense.id }).commit();
      await remember({ result: "buyer", ref: fromBuyer.receipt, amount: c.amount });
      await notifyOwner({
        kind: "bank",
        title: `${money(c.amount)} in: ${fromBuyer.name}'s payment`,
        lines: [
          `Your bank's text of ${whenText(c)} matches the payment you logged for ${fromBuyer.name}${fromBuyer.receipt ? ` (receipt ${fromBuyer.receipt})` : ""}, so ${expense.ref ?? "it"} went into the books as their payment (Customer Deposits).`,
        ],
        links: [{ label: "Open the buyers", url: "/todo/buyers" }],
      });
      return outcome("buyer", fromBuyer.receipt, expense.id, [expense.id]);
    }

    const twin = await typedTwin(c);
    if (twin) {
      // Typed already: the text confirms it, and nothing in the books changes.
      await client.patch(twin.id).set({ bank: { ...note, matched: true } }).commit();
      await client.patch(textId).set({ result: "matched", expenseId: twin.id }).commit();
      await remember({ result: "matched", ref: twin.ref, amount: c.amount });
      return outcome("matched", twin.ref, twin.id);
    }

    // Everything else waits for him to say what it was (18 Dec 2026): nothing goes into the books or QuickBooks before.
    // The likely one is offered first: the buyer the bank's words name ("... BY <the buyer's name>", as a buyer's deposit
    // of 4 Nov 2026 came), Leo for his big transfers, a top-up from his own account for the small ones (bankChain.ts).
    const named = await buyerNamedIn(c.narration);
    const suggest = suggestCredit(c, ours, named ? { buyerId: named.buyerId, name: named.name } : null);
    await client.patch(textId).set({ result: "pending", ...(suggest ? { suggest } : {}) }).commit();
    await remember({ result: "pending", ref: null, amount: c.amount });
    after(() => tellAboutCredit(textId));
    return outcome("pending");
  } catch (error) {
    // Let it come again (a resend counts), and tell him it's not in.
    await client.delete(textId).catch(() => {});
    await remember({ result: "failed", ref: null, amount: c.amount });
    await notifyOwner({
      kind: "bank",
      title: "A bank text couldn't be added",
      lines: [`${money(c.amount)} on ${whenText(c)}: something went wrong on our side, so it isn't in the expenses. Add it by hand.`],
      links: [{ label: "Open the expenses", url: "/todo/expenses" }],
      urgent: true,
    });
    throw error;
  }
}
