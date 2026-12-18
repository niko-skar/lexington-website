import "server-only";

import { notifyOwner } from "@/lib/alerts/notify";
import { BUYER_MARK } from "@/lib/buyers/shared";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { BANK_TEXT_PREFIX, BANK_TEXT_SETTINGS_ID } from "@/lib/site/ids";
import { TodoError } from "@/lib/todo/server";
import type { TodoMe } from "@/lib/todo/shared";
import { accountEnd, whenText, type BankText } from "./bankParse";
import { createExpense } from "./server";
import { creditWords, money, type BankNote, type BankSuggest, type Expense, type FromBank } from "./shared";

// The bank's texts waiting in the app until Niko says what each one was (Niko, 18 Dec 2026: "ultimately what I want is
// all bank texts to come through the app and I can allocate them accordingly"). Money out waited like this from the
// start (lib/expenses/bankDebit.ts); money in used to go straight into the books as Leo's, and the ones that weren't
// had to be deleted, in the app and by hand in QuickBooks (cleared 17 Dec 2026). Now nothing from
// a text reaches the books or QuickBooks until he says: Leo's money or a buyer's payment in one tap (the text's likely
// one is offered first), anyone else in the form, or "My own transfer" (between his own accounts: counted in the
// account's balance, never in the books). The bank's fees still file themselves, and a text for something he typed or
// logged already (same day, same amount) only confirms it.

const ID_RE = new RegExp(`^${BANK_TEXT_PREFIX}[a-f0-9]{12}$`);

const noteOf = (c: Pick<BankText, "date" | "time" | "account" | "balance">, matched: boolean): BankNote => ({
  at: `${c.date}${c.time ? ` ${c.time}` : ""}`,
  account: c.account,
  balance: c.balance,
  matched,
});

type Row = Omit<FromBank, "siteAccount" | "fees" | "where" | "suggest"> & { location: string | null; suggest: BankSuggest | null };

/** The texts waiting in the app (or the ones asked for, while still waiting), newest first, money out with its fees. */
export async function listWaiting(ids: string[] | null = null): Promise<FromBank[]> {
  const client = getBuyersClient();
  const rows = await client.fetch<Row[]>(
    `*[_type == "bankText" && string::startsWith(_id, $prefix) && result == "pending" && (!$some || _id in $ids)] | order(date desc, coalesce(stamp, time) desc)[0...300]{ "id": _id, "direction": coalesce(direction, "credit"), amount, date, time, account, narration, location, balance, receivedAt, suggest }`,
    { prefix: BANK_TEXT_PREFIX, some: ids !== null, ids: ids ?? [] }
  );
  if (!rows.length) return [];
  const [fees, settings] = await Promise.all([
    client.fetch<Array<{ feeOf: string; amount: number; ref: string | null }>>(`*[_type == "bankText" && feeOf in $ids]{ feeOf, amount, "ref": *[_id == ^.expenseId][0].ref }`, { ids: rows.map((r) => r.id) }),
    client.fetch<{ accounts?: string[] } | null>(`*[_id == $id][0]{ accounts }`, { id: BANK_TEXT_SETTINGS_ID }),
  ]);
  const accounts = settings?.accounts ?? [];
  return rows.map((r) => ({
    id: r.id,
    direction: r.direction === "debit" ? "debit" : "credit",
    amount: r.amount,
    date: r.date,
    time: r.time ?? "",
    account: r.account,
    siteAccount: accounts.length === 0 || accounts.includes(r.account),
    narration: r.narration ?? "",
    where: r.location ?? "",
    balance: r.balance ?? null,
    receivedAt: r.receivedAt,
    fees: fees.filter((f) => f.feeOf === r.id).map((f) => ({ amount: f.amount, ref: f.ref })),
    suggest: r.direction === "debit" ? null : (r.suggest ?? null),
  }));
}

export interface WaitingText {
  id: string;
  direction: "credit" | "debit";
  /** The bank's note for the entry made from it. */
  note: BankNote;
  rev: string;
}

type Doc = BankText & { _id: string; _rev: string };
const waitingOf = (d: Doc, matched: boolean): WaitingText => ({ id: d._id, direction: d.direction === "debit" ? "debit" : "credit", note: noteOf(d, matched), rev: d._rev });

/** A text waiting in the app, to make an entry from (null when it isn't waiting any more). */
export async function waitingText(id: unknown): Promise<WaitingText | null> {
  if (typeof id !== "string" || !ID_RE.test(id)) return null;
  const d = await getBuyersClient().fetch<Doc | null>(`*[_id == $id && _type == "bankText" && result == "pending"][0]`, { id });
  return d ? waitingOf(d, false) : null;
}

/** A text waiting for the same day and amount as an entry being typed (money in for a money in, out for an expense): typing it is saying what it was. */
export async function waitingFor(date: unknown, amount: unknown, direction: "credit" | "debit"): Promise<WaitingText | null> {
  const value = typeof amount === "number" ? amount : Number(String(amount ?? "").replace(/,/g, ""));
  if (typeof date !== "string" || !(value > 0)) return null;
  const d = await getBuyersClient().fetch<Doc | null>(
    `*[_type == "bankText" && string::startsWith(_id, $prefix) && coalesce(direction, "credit") == $direction && result == "pending" && date == $date && amount > $low && amount < $high] | order(stamp asc)[0]`,
    { prefix: BANK_TEXT_PREFIX, direction, date, low: value - 0.005, high: value + 0.005 }
  );
  return d ? waitingOf(d, true) : null;
}

/** The text is an entry now (made from it, or typed and matched to it). */
export async function settleText(text: { id: string; rev: string }, expenseId: string, how: "completed" | "matched"): Promise<void> {
  await getBuyersClient().patch(text.id).ifRevisionId(text.rev).set({ result: how, expenseId }).commit();
}

/** "Not an expense" (money out: between his own accounts, cash taken out) or "My own transfer" (money in), and back again. */
export async function putAside(id: unknown, back: boolean): Promise<void> {
  if (typeof id !== "string" || !ID_RE.test(id)) throw new TodoError(404, "That bank text isn't there any more.");
  const client = getBuyersClient();
  const d = await client.fetch<{ result: string; _rev: string } | null>(`*[_id == $id && _type == "bankText"][0]{ result, _rev }`, { id });
  if (!d) throw new TodoError(404, "That bank text isn't there any more.");
  if (back ? d.result !== "dismissed" : d.result !== "pending") throw new TodoError(409, back ? "That one is back already." : "That one isn't waiting any more.");
  await client
    .patch(id)
    .ifRevisionId(d._rev)
    .set({ result: back ? "pending" : "dismissed", ...(back ? {} : { dismissedAt: new Date().toISOString() }) })
    .commit();
}

/**
 * One tap on a money in: Leo's money (his loan), or the buyer the bank's text names (their payment: Customer Deposits,
 * with "Log it as their payment" on it for the receipt). Made by Niko himself, then off to the Google Sheet and
 * QuickBooks (the route does that).
 */
export async function allocateCredit(me: TodoMe, id: unknown, as: "leo" | "buyer"): Promise<Expense> {
  if (typeof id !== "string" || !ID_RE.test(id)) throw new TodoError(404, "That bank text isn't there any more.");
  const client = getBuyersClient();
  const t = await client.fetch<(Doc & { result: string; suggest?: BankSuggest | null }) | null>(`*[_id == $id && _type == "bankText"][0]`, { id });
  if (!t || t.direction === "debit") throw new TodoError(404, "That bank text isn't there any more.");
  if (t.result !== "pending") throw new TodoError(409, "That one isn't waiting any more.");
  const buyer = as === "buyer" && t.suggest?.kind === "buyer" ? t.suggest : null;
  if (as === "buyer" && !buyer) throw new TodoError(400, "The bank's text names no buyer: use “Someone else” and say who.");

  // Claim it first: a second tap (or another phone) files it once.
  try {
    await client.patch(id).ifRevisionId(t._rev).set({ result: "working" }).commit();
  } catch {
    throw new TodoError(409, "That one is being filed already.");
  }
  try {
    const expense = await createExpense(
      me,
      {
        kind: "inflow",
        forWho: "Site",
        date: t.date,
        amount: t.amount,
        method: "Bank transfer",
        supplier: buyer ? `${buyer.name} ${BUYER_MARK}` : "Leo",
        description: `From the bank's text${t.time ? ` (${t.time})` : ""}: ${creditWords({ narration: t.narration ?? "" })}`,
      },
      { bank: noteOf(t, false) }
    );
    await client
      .patch(id)
      .set({ result: "completed", expenseId: expense.id, said: as, ...(buyer ? { buyerId: buyer.buyerId } : {}) })
      .commit();
    return expense;
  } catch (error) {
    await client.patch(id).set({ result: "pending" }).commit().catch(() => {});
    throw error;
  }
}

/** The phone alert for a money in waiting in the app. */
export async function tellAboutCredit(id: string): Promise<void> {
  try {
    const [t] = await listWaiting([id]);
    if (!t) return;
    const open = `/todo/expenses?debit=${id}`;
    const s = t.suggest;
    const guess =
      s?.kind === "leo"
        ? "It looks like Leo's money: one tap files it."
        : s?.kind === "own"
          ? "It looks like a move from another of your own accounts."
          : s?.kind === "buyer"
            ? `The bank's text names ${s.name}: one tap files it as their payment.`
            : null;
    await notifyOwner({
      kind: "bank",
      title: `${money(t.amount)} came in: who was it from?`,
      lines: [
        `From your bank's text of ${whenText(t)}${t.siteAccount ? "" : ` (account ending ${accountEnd(t.account)})`}: ${creditWords(t).toLowerCase()}.`,
        ...(guess ? [guess] : []),
        "Nothing goes into the books or QuickBooks until you say.",
      ],
      links: [{ label: "Say who it's from", url: open }],
      // The account Leo pays into buzzes the phone; another account's wait quietly in Alerts.
      urgent: t.siteAccount,
      open,
      tag: `credit-${id}`,
    });
  } catch (error) {
    console.error("[bank credit] alert failed:", error instanceof Error ? error.message : error);
  }
}
