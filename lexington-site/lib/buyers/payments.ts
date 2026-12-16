import "server-only";
import { randomBytes } from "node:crypto";

import { notifyOwner } from "@/lib/alerts/notify";
import { usdEquivalent } from "@/lib/currency";
import { markReceiptEmailed, sendReceiptEmail } from "@/lib/receipts/email";
import { byDateThenKey, ensureReceiptNumbers } from "@/lib/receipts/issue";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import type { BuyerAccount, Payment } from "@/lib/sanity/buyersTypes";
import { readSettings, settingsFromJson } from "@/lib/filings/settings";
import { cleanCard, paymentHasVat, switchDay } from "@/lib/filings/shared";
import { BANK_TEXT_PREFIX, EXPENSE_PREFIX, FILINGS_ID, isId } from "@/lib/site/ids";
import { cleanText, TodoError } from "@/lib/todo/server";
import {
  BUYER_MARK,
  BUYER_METHODS,
  buyerFrom,
  cleanEvat,
  isEmail,
  KYC_ID_TYPES,
  KYC_SOURCES,
  MAX_ID_NUMBER,
  MAX_KYC_NOTE,
  MAX_NOTE,
  namesBuyer,
  paymentText,
  TIE_DAYS,
  type BuyerKyc,
  type BuyerPaymentRow,
  type BuyerRow,
  type BuyersData,
} from "./shared";

// Buyer payments logged in the site app (lib/buyers/shared.ts says what and why). The payment is written onto the
// buyer's account exactly as one typed in Studio (so the portal, the receipts and the admin pages all see it the
// same way), numbered at once, and its receipt emailed there and then; should the email fail, the five-minute
// receipt run (lib/receipts/email.ts) tries again. A payment can be a money in of the expenses (the bank's text of
// it): logged from that money in, or tied to it afterwards; one payment is one money in.

/** Buyers only (never an admin or a site login), published accounts only (not a Studio draft). */
const BUYERS = `*[_type == "buyerAccount" && coalesce(role, "buyer") == "buyer" && !(_id in path("drafts.**"))]`;
const receiptDocId = (buyerId: string, key: string) => `receipt-${buyerId}-${key}`;
/** A buyer's ID and source of money (lib/buyers/shared.ts BuyerKyc): one document each, the same on the live site and a test copy (as the buyers are). */
const kycDocId = (buyerId: string) => `buyerkyc-${buyerId}`;

type AccountRow = { id: string; name: string | null; email: string; unit: string | null; priceUSD: number | null; listPriceUSD: number | null; payments: Payment[] | null };
type ReceiptRow = { buyerId: string; paymentKey: string; number: string; emailedAt: string | null; emailedTo: string | null; emailError: string | null; skipEmail: boolean | null; evat: string | null };
type KycRow = Partial<BuyerKyc> & { buyerId: string };

const kycOf = (r: KycRow | undefined): BuyerKyc | null =>
  r && KYC_ID_TYPES.some((t) => t.value === r.idType) && r.idNumber && KYC_SOURCES.some((t) => t.value === r.source)
    ? { idType: r.idType!, idNumber: r.idNumber, source: r.source!, note: r.note ?? null, by: r.by ?? "", at: r.at ?? "" }
    : null;
type TieRow = { buyerId: string | null; key: string; id: string; ref: string | null };

/** Which money in each payment is: the money in carries it (buyerPayment), or (older) the bank's text that matched it. */
async function paymentTies(): Promise<Map<string, { id: string; ref: string | null }>> {
  const rows = await getBuyersClient().fetch<{ entries: TieRow[]; texts: TieRow[] }>(
    `{
      "entries": *[_type == "siteExpense" && string::startsWith(_id, $prefix) && defined(buyerPayment.key)]{ "buyerId": buyerPayment.buyerId, "key": buyerPayment.key, "id": _id, ref },
      "texts": *[_type == "bankText" && string::startsWith(_id, $textPrefix) && defined(buyerPaymentKey) && defined(*[_id == ^.expenseId][0]._id)]{ buyerId, "key": buyerPaymentKey, "id": expenseId, "ref": *[_id == ^.expenseId][0].ref }
    }`,
    { prefix: EXPENSE_PREFIX, textPrefix: BANK_TEXT_PREFIX }
  );
  const out = new Map<string, { id: string; ref: string | null }>();
  for (const r of [...rows.texts, ...rows.entries]) out.set(`${r.buyerId ?? ""}|${r.key}`, { id: r.id, ref: r.ref ?? null });
  return out;
}

export async function listBuyers(): Promise<BuyersData> {
  const client = getBuyersClient();
  // Tax & filings' settings come in the same call (the switch-over, the VAT date): no request more for them.
  const [{ accounts, filings }, ties] = await Promise.all([
    client.fetch<{ accounts: AccountRow[]; filings: string | null }>(
      `{ "accounts": ${BUYERS} | order(unitNumber asc){ "id": _id, name, email, "unit": unitNumber, "priceUSD": contractPriceUSD, listPriceUSD, payments }, "filings": *[_id == $filings][0].json }`,
      { filings: FILINGS_ID }
    ),
    paymentTies(),
  ]);
  const settings = settingsFromJson(filings);
  const { receipts, kyc } = await client.fetch<{ receipts: ReceiptRow[]; kyc: KycRow[] }>(
    `{
      "receipts": *[_type == "receipt" && buyerId in $ids]{ buyerId, paymentKey, number, emailedAt, emailedTo, emailError, skipEmail, evat },
      "kyc": *[_type == "buyerKyc" && buyerId in $ids]{ buyerId, idType, idNumber, source, note, by, at }
    }`,
    { ids: accounts.map((a) => a.id) }
  );
  const receiptOf = new Map(receipts.map((r) => [`${r.buyerId}|${r.paymentKey}`, r]));
  const kycById = new Map(kyc.map((r) => [r.buyerId, r]));
  let lastRate: { date: string; rate: number } | null = null;

  const buyers: BuyerRow[] = accounts.map((a) => {
    const payments = (a.payments ?? []).filter((p) => p && p._key && p.amount > 0);
    let paidUSD = 0;
    let missingRate = 0;
    const rows: BuyerPaymentRow[] = [...payments].sort(byDateThenKey).reverse().map((p) => {
      const inUsd = usdEquivalent(p);
      if (inUsd === null) missingRate++;
      else paidUSD += inUsd;
      if (p.currency === "GHS" && p.exchangeRate && p.date && (!lastRate || p.date > lastRate.date)) lastRate = { date: p.date, rate: p.exchangeRate };
      const r = receiptOf.get(`${a.id}|${p._key}`);
      return {
        key: p._key as string,
        amount: p.amount,
        currency: p.currency === "USD" ? "USD" : "GHS",
        exchangeRate: p.exchangeRate ?? null,
        date: p.date ?? null,
        method: p.method ?? null,
        note: p.note ?? null,
        usd: inUsd === null ? null : Math.round(inUsd * 100) / 100,
        receipt: r?.number ?? null,
        emailedAt: r?.emailedAt ?? null,
        emailedTo: r?.emailedTo ?? null,
        emailError: r?.emailError ?? null,
        noEmail: r?.skipEmail === true,
        entry: ties.get(`${a.id}|${p._key}`) ?? ties.get(`|${p._key}`) ?? null,
        vat: paymentHasVat({ id: a.id, payments }, p.date ?? null, settings),
        evat: r?.evat ?? null,
      };
    });
    const priceUSD = a.priceUSD ?? 0;
    return {
      id: a.id,
      name: a.name?.trim() || a.email,
      email: a.email,
      unit: a.unit ?? null,
      priceUSD,
      listPriceUSD: a.listPriceUSD ?? null,
      paidUSD: Math.round(paidUSD * 100) / 100,
      missingRate,
      balanceUSD: Math.max(Math.round((priceUSD - paidUSD) * 100) / 100, 0),
      payments: rows,
      kyc: kycOf(kycById.get(a.id)),
    };
  });
  return {
    buyers,
    lastRate: (lastRate as { rate: number } | null)?.rate ?? null,
    tax: { from: switchDay(settings), vatFrom: settings.vatFrom, vatBuyers: settings.vatBuyers },
  };
}

const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const number = (value: unknown) => (typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/,/g, "")) : NaN);
const cedis = (amount: number) => paymentText({ amount, currency: "GHS" });

/* ---------- money in that is a buyer's payment ---------- */

/** A money in of the expenses, as a buyer's payment sees it. */
interface MoneyIn {
  id: string;
  rev: string;
  ref: string | null;
  kind: string;
  amount: number;
  date: string;
  supplier: string;
  /** The payment it is already, if any. */
  tie: { buyerId: string; key: string } | null;
  /** The bank's text that added or confirmed it. */
  textId: string | null;
}

const MONEY_IN_FIELDS = `"id": _id, "rev": _rev, ref, "kind": coalesce(kind, "expense"), amount, date, "supplier": coalesce(supplier, ""), "tie": buyerPayment{ buyerId, key }, "textId": *[_type == "bankText" && expenseId == ^._id][0]._id`;
const MONEY_IN = `{ ${MONEY_IN_FIELDS} }`;

async function moneyIn(id: unknown): Promise<MoneyIn> {
  if (!isId(EXPENSE_PREFIX, id)) throw new TodoError(404, "That money in isn't there any more.");
  const row = await getBuyersClient().fetch<MoneyIn | null>(`*[_id == $id && _type == "siteExpense"][0] ${MONEY_IN}`, { id });
  if (!row) throw new TodoError(404, "That money in isn't there any more.");
  if (row.kind !== "inflow") throw new TodoError(400, "Only money in can be a buyer's payment.");
  return row;
}

async function buyerAccount(id: unknown): Promise<BuyerAccount> {
  const buyer = await getBuyersClient().fetch<BuyerAccount | null>(`${BUYERS}[_id == $id][0]`, { id: typeof id === "string" ? id : "" });
  if (!buyer) throw new TodoError(404, "That buyer isn't there any more.");
  return buyer;
}

/** The money in a payment is already (another one can't be it too), or null. */
async function moneyInOf(buyerId: string, key: string): Promise<{ id: string; ref: string | null } | null> {
  return getBuyersClient().fetch<{ id: string; ref: string | null } | null>(
    `coalesce(
      *[_type == "siteExpense" && string::startsWith(_id, $prefix) && buyerPayment.buyerId == $buyerId && buyerPayment.key == $key][0]{ "id": _id, ref },
      *[_type == "bankText" && string::startsWith(_id, $textPrefix) && buyerPaymentKey == $key && defined(*[_id == ^.expenseId][0]._id)][0]{ "id": expenseId, "ref": *[_id == ^.expenseId][0].ref }
    )`,
    { prefix: EXPENSE_PREFIX, textPrefix: BANK_TEXT_PREFIX, buyerId, key }
  );
}

/**
 * The money in is this payment: it says so, it's from that buyer in the books ("Dr. Jane Q. Doe (buyer)", held
 * in Customer Deposits, never Leo's money: lib/quickbooks/feed.ts), and the bank's text behind it is that payment's.
 * Refused when the money in changed since it was read (two taps, or two phones).
 */
async function tie(entry: MoneyIn, buyer: Pick<BuyerAccount, "_id" | "name" | "email">, key: string, by: string): Promise<void> {
  const client = getBuyersClient();
  try {
    await client
      .patch(entry.id)
      .ifRevisionId(entry.rev)
      .set({ buyerPayment: { buyerId: buyer._id, key }, supplier: buyerFrom(buyer.name?.trim() || buyer.email), updatedAt: new Date().toISOString(), updatedBy: by })
      .commit();
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 409) throw new TodoError(409, `${entry.ref ?? "That money in"} changed a moment ago: open it again.`);
    throw error;
  }
  if (entry.textId) await client.patch(entry.textId).set({ result: "buyer", buyerId: buyer._id, buyerPaymentKey: key }).commit().catch(() => {});
}

/** The money in is no one's payment any more (who it's from stays as it is, unless `supplier` is given). */
async function untie(entry: Pick<MoneyIn, "id" | "textId">, by: string, supplier?: string): Promise<void> {
  const client = getBuyersClient();
  await client
    .patch(entry.id)
    .unset(["buyerPayment"])
    .set({ ...(supplier !== undefined ? { supplier } : {}), updatedAt: new Date().toISOString(), updatedBy: by })
    .commit();
  if (entry.textId) await client.patch(entry.textId).unset(["buyerPaymentKey"]).set({ result: "added" }).commit().catch(() => {});
}

const dayShift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * A cedi payment logged in Buyers: the money in for it, when there's exactly one already marked as this buyer's (the
 * bank's text named them) for the same amount within TIE_DAYS, is that payment. Returns its reference.
 */
async function tieByItself(buyer: BuyerAccount, key: string, amount: number, date: string, by: string): Promise<string | null> {
  const rows = await getBuyersClient().fetch<Array<MoneyIn & { textBuyer: string | null; textKey: string | null }>>(
    `*[_type == "siteExpense" && string::startsWith(_id, $prefix) && coalesce(kind, "expense") == "inflow" && !defined(buyerPayment) && amount > $low && amount < $high && date >= $from && date <= $to]{
      ${MONEY_IN_FIELDS},
      "textBuyer": *[_type == "bankText" && expenseId == ^._id][0].buyerId,
      "textKey": *[_type == "bankText" && expenseId == ^._id][0].buyerPaymentKey
    }`,
    { prefix: EXPENSE_PREFIX, low: amount - 0.005, high: amount + 0.005, from: dayShift(date, -TIE_DAYS), to: dayShift(date, TIE_DAYS) }
  );
  const name = buyer.name?.trim() ?? "";
  const theirs = rows.filter(
    (r) => !r.textKey && r.supplier.includes(BUYER_MARK) && (r.textBuyer ? r.textBuyer === buyer._id : !!name && namesBuyer(r.supplier.replace(BUYER_MARK, ""), name))
  );
  if (theirs.length !== 1) return null;
  try {
    await tie(theirs[0], buyer, key, by);
    return theirs[0].ref ?? "the money in";
  } catch {
    return null;
  }
}

/* ---------- a payment ---------- */

export type Emailed = { ok: true; to: string } | { ok: false; error: string; noEmail?: boolean };

/**
 * A payment from a buyer: onto their account, numbered, its receipt emailed to them (kept for the office to send when
 * they have no email). With `expenseId`: it is that money in (in cedis, its amount), tied to it from the start.
 */
export async function logBuyerPayment(
  body: Record<string, unknown>,
  by = "The office"
): Promise<{
  data: BuyersData;
  receipt: string | null;
  emailed: Emailed;
  /** The money in this payment is: the one it was logged from, or one found by itself. */
  expenseId: string | null;
  /** Found by itself (logged in Buyers): its reference. */
  tiedRef: string | null;
  /** Paid from the switch-over by a buyer whose ID and source of money aren't written down yet. */
  needsKyc: boolean;
}> {
  const client = getBuyersClient();
  const buyer = await buyerAccount(body.buyerId);

  const amount = Math.round(number(body.amount) * 100) / 100;
  if (!(amount > 0) || amount > 100_000_000) throw new TodoError(400, "Type the amount paid.");
  if (body.currency !== "USD" && body.currency !== "GHS") throw new TodoError(400, "Pick US$ or GH₵.");
  const currency = body.currency;
  let exchangeRate: number | undefined;
  if (currency === "GHS") {
    exchangeRate = Math.round(number(body.exchangeRate) * 10_000) / 10_000;
    if (!(exchangeRate > 1 && exchangeRate < 1000)) throw new TodoError(400, "Type the rate used: cedis per US dollar that day.");
  }
  const date = typeof body.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) && !Number.isNaN(Date.parse(`${body.date}T00:00:00Z`)) ? body.date : "";
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  if (!date || date > tomorrow || date < "2024-01-01") throw new TodoError(400, "Pick the day it was paid.");
  const method = BUYER_METHODS.find((m) => m.value === body.method)?.value;
  if (!method) throw new TodoError(400, "Pick how it was paid.");
  const note = cleanText(body.note, MAX_NOTE, "note");
  const evat = cleanEvat(body.evat);
  if (evat === undefined) throw new TodoError(400, "The E-VAT invoice number is letters and figures (and - / .) only.");
  // From the switch-over the company takes no cash from buyers (lib/buyers/shared.ts KYC_ID_TYPES says why).
  const from = switchDay((await readSettings()).settings);
  if (method === "cash" && from && date >= from) {
    throw new TodoError(400, `From ${longDay(from)} buyers pay into the company's bank account, not in cash. If they bring cash, have them pay it in at the bank, then log it as a bank transfer.`);
  }

  // Logged from a money in: that money, in cedis, and not someone's payment already.
  const entry = body.expenseId === undefined || body.expenseId === null || body.expenseId === "" ? null : await moneyIn(body.expenseId);
  if (entry?.tie) throw new TodoError(409, `${entry.ref ?? "That money in"} is a buyer's payment already: open it again.`);
  if (entry && (currency !== "GHS" || Math.abs(amount - entry.amount) > 0.005)) throw new TodoError(400, `It's the ${cedis(entry.amount)} that came in: log that, in cedis.`);

  // The money in first (two taps can't log it twice), then the payment onto the account, as Studio writes a payment.
  const key = randomBytes(6).toString("hex");
  if (entry) await tie(entry, buyer, key, by);
  try {
    await client
      .patch(buyer._id)
      .setIfMissing({ payments: [] })
      .append("payments", [{ _key: key, _type: "payment", amount, currency, ...(exchangeRate ? { exchangeRate } : {}), date, method, ...(note ? { note } : {}) }])
      .commit();
  } catch (error) {
    if (entry) await untie(entry, by, entry.supplier).catch(() => {});
    throw error;
  }
  // Logged in Buyers: the money in already named after them for it (the bank's text) is this payment.
  const tiedRef = !entry && currency === "GHS" ? await tieByItself(buyer, key, amount, date, by) : null;
  const expenseId = entry?.id ?? (tiedRef ? ((await moneyInOf(buyer._id, key))?.id ?? null) : null);

  // Its receipt number now, and the email straight away (the scheduled run would wait ten minutes for a Studio typo).
  const fresh = await client.fetch<BuyerAccount>(`*[_id == $id][0]`, { id: buyer._id });
  const numbers = await ensureReceiptNumbers(buyer._id, fresh.payments);
  const receipt = numbers.get(key) ?? null;
  const docId = receiptDocId(buyer._id, key);
  // The E-VAT invoice issued already: its number is on the receipt that goes now.
  if (evat && receipt) await client.patch(docId).set({ evat, evatBy: by, evatAt: new Date().toISOString() }).commit().catch(() => {});
  // From the switch-over, a buyer paying without their ID and source of money written down is flagged (the office adds them).
  const needsKyc = !!from && date >= from && !(await client.fetch<boolean>(`defined(*[_id == $id][0]._id)`, { id: kycDocId(buyer._id) }).catch(() => true));
  // A buyer with a username and no email: the receipt is made and kept, never emailed; the office sends it.
  if (!isEmail(fresh.email)) {
    await client.patch(docId).set({ skipEmail: true }).commit().catch(() => {});
    await notifyOwner({
      kind: "receipt",
      title: `Receipt ${receipt ?? ""} for ${fresh.name} is ready to send`.replace("  ", " "),
      lines: [`${paymentText({ amount, currency })} · unit ${fresh.unitNumber ?? "—"} · no email on this account: open it and send it yourself.`],
      links: [
        { label: "Open the receipt", url: `/admin/receipts/${fresh._id}/${key}` },
        { label: "Open their page", url: `/admin/${fresh._id}` },
      ],
    });
    return { data: await listBuyers(), receipt, emailed: { ok: false, noEmail: true, error: "No email on this account." }, expenseId, tiedRef, needsKyc };
  }
  const claimed = await client
    .fetch<{ _rev: string } | null>(`*[_id == $id][0]{ _rev }`, { id: docId })
    .then((r) => (r ? client.patch(docId).ifRevisionId(r._rev).set({ emailClaimedAt: new Date().toISOString() }).commit() : null))
    .catch(() => null);
  let emailed: Emailed;
  if (!claimed) emailed = { ok: false, error: "The receipt is being sent already." };
  else {
    const result = await sendReceiptEmail(fresh, key);
    if (result.ok) {
      await markReceiptEmailed(buyer._id, key, result.to);
      emailed = { ok: true, to: result.to };
      await notifyOwner({
        kind: "receipt",
        title: `Receipt ${result.number} emailed to ${fresh.name}`,
        lines: [`${paymentText({ amount, currency })} · unit ${fresh.unitNumber ?? "—"} · sent to ${result.to}.`],
        links: [{ label: "Open their page", url: `/admin/${fresh._id}` }],
      });
    } else {
      emailed = { ok: false, error: result.error };
      // The receipt run tries again in a few minutes.
      await client
        .patch(docId)
        .setIfMissing({ emailAttempts: 0 })
        .inc({ emailAttempts: 1 })
        .set({ emailError: result.error.slice(0, 200) })
        .unset(["emailClaimedAt"])
        .commit()
        .catch(() => {});
    }
  }
  return { data: await listBuyers(), receipt, emailed, expenseId, tiedRef, needsKyc };
}

/**
 * A payment's E-VAT invoice number (from GRA's E-VAT system), typed in Buyers once the invoice is issued: it's on the
 * payment's receipt from then on (not emailed again: GRA's system gives the buyer the invoice itself). Empty: taken off.
 */
export async function setPaymentEvat(body: Record<string, unknown>, by: string): Promise<BuyersData> {
  const client = getBuyersClient();
  const buyer = await buyerAccount(body.buyerId);
  const key = typeof body.key === "string" ? body.key : "";
  if (!(buyer.payments ?? []).some((p) => p && p._key === key && p.amount > 0)) throw new TodoError(404, "That payment isn't on their page any more.");
  const evat = cleanEvat(body.evat);
  if (evat === undefined) throw new TodoError(400, "The E-VAT invoice number is letters and figures (and - / .) only.");
  const docId = receiptDocId(buyer._id, key);
  if (!(await client.fetch<boolean>(`defined(*[_id == $id][0]._id)`, { id: docId }))) await ensureReceiptNumbers(buyer._id, buyer.payments);
  if (evat) await client.patch(docId).set({ evat, evatBy: by, evatAt: new Date().toISOString() }).commit();
  else await client.patch(docId).unset(["evat", "evatBy", "evatAt"]).commit();
  return listBuyers();
}

/**
 * A buyer's ID and where their money comes from, written down by the office (lib/buyers/shared.ts BuyerKyc). A Ghana
 * Card is checked as one (GHA-123456789-0); a passport or other ID as typed.
 */
export async function saveBuyerKyc(body: Record<string, unknown>, by: string): Promise<BuyersData> {
  const buyer = await buyerAccount(body.buyerId);
  const idType = KYC_ID_TYPES.find((t) => t.value === body.idType)?.value;
  if (!idType) throw new TodoError(400, "Pick the kind of ID.");
  const typed = cleanText(body.idNumber, MAX_ID_NUMBER, "ID number").toUpperCase();
  if (!typed) throw new TodoError(400, "Type the number on their ID.");
  const idNumber = idType === "ghana-card" ? cleanCard(typed) : typed;
  if (!idNumber || (idType === "ghana-card" && !idNumber.startsWith("GHA-"))) throw new TodoError(400, "A Ghana Card number is GHA-, nine figures, a dash and one figure.");
  const source = KYC_SOURCES.find((t) => t.value === body.source)?.value;
  if (!source) throw new TodoError(400, "Pick where the money comes from.");
  const note = cleanText(body.note, MAX_KYC_NOTE, "note");
  if (source === "other" && !note) throw new TodoError(400, "Say where the money comes from.");
  await getBuyersClient().createOrReplace({ _id: kycDocId(buyer._id), _type: "buyerKyc", buyerId: buyer._id, idType, idNumber, source, note: note || null, by, at: new Date().toISOString() });
  return listBuyers();
}

/**
 * "That's this money": a payment already on the buyer's page (logged in Buyers, or typed in Studio) is this money in.
 * Nothing is emailed (its receipt went when it was logged). A cedi payment must be the same amount.
 */
export async function tieBuyerPayment(body: Record<string, unknown>, by: string): Promise<{ data: BuyersData; expenseId: string }> {
  const entry = await moneyIn(body.expenseId);
  const buyer = await buyerAccount(body.buyerId);
  const key = typeof body.key === "string" ? body.key : "";
  const payment = (buyer.payments ?? []).find((p) => p && p._key === key && p.amount > 0);
  if (!payment) throw new TodoError(404, "That payment isn't on their page any more.");
  if (entry.tie) {
    if (entry.tie.buyerId === buyer._id && entry.tie.key === key) return { data: await listBuyers(), expenseId: entry.id };
    throw new TodoError(409, `${entry.ref ?? "That money in"} is another payment already: open it again.`);
  }
  const other = await moneyInOf(buyer._id, key);
  if (other && other.id !== entry.id) throw new TodoError(409, `That payment is ${other.ref ?? "another money in"} already.`);
  if (payment.currency !== "USD" && Math.abs(payment.amount - entry.amount) > 0.005) {
    throw new TodoError(400, `That payment is ${paymentText({ amount: payment.amount, currency: "GHS" })} and ${entry.ref ?? "this money in"} is ${cedis(entry.amount)}: not the same money.`);
  }
  await tie(entry, buyer, key, by);
  return { data: await listBuyers(), expenseId: entry.id };
}

/** "Not this payment": the money in is no one's payment any more (the payment stays on their page, as it is). */
export async function untieBuyerPayment(body: Record<string, unknown>, by: string): Promise<{ data: BuyersData; expenseId: string }> {
  const entry = await moneyIn(body.expenseId);
  if (entry.tie) await untie(entry, by);
  return { data: await listBuyers(), expenseId: entry.id };
}

/**
 * A buyer's payment in cedis for this day and amount, not yet tied to a bank text or a money in: the bank's credit
 * text for it is that payment, not money from Leo (lib/expenses/bankText.ts).
 */
export async function buyerPaymentFor(date: string, amount: number): Promise<{ buyerId: string; name: string; key: string; receipt: string | null } | null> {
  const client = getBuyersClient();
  const rows = await client.fetch<Array<{ id: string; name: string | null; email: string; keys: string[] | null }>>(
    `${BUYERS}[count(payments[currency == "GHS" && date == $date && amount > $low && amount < $high]) > 0]{ "id": _id, name, email, "keys": payments[currency == "GHS" && date == $date && amount > $low && amount < $high]._key }`,
    { date, low: amount - 0.005, high: amount + 0.005 }
  );
  for (const row of rows) {
    for (const key of row.keys ?? []) {
      const taken = await client.fetch<boolean>(
        `defined(*[_type == "bankText" && buyerPaymentKey == $key][0]._id) || defined(*[_type == "siteExpense" && string::startsWith(_id, $prefix) && buyerPayment.key == $key][0]._id)`,
        { key, prefix: EXPENSE_PREFIX }
      );
      if (taken) continue;
      const receipt = await client.fetch<string | null>(`*[_id == $id][0].number`, { id: receiptDocId(row.id, key) });
      return { buyerId: row.id, name: row.name?.trim() || row.email, key, receipt };
    }
  }
  return null;
}

/**
 * The buyer a bank credit's narration names (namesBuyer in lib/buyers/shared.ts), among the accounts with a contract
 * price. Two buyers named: it can't tell which, so neither.
 */
export async function buyerNamedIn(narration: string | null | undefined): Promise<{ buyerId: string; name: string } | null> {
  if (!narration?.trim()) return null;
  const rows = await getBuyersClient().fetch<Array<{ id: string; name: string }>>(`${BUYERS}[contractPriceUSD > 0 && defined(name)]{ "id": _id, name }`);
  const hits = rows.filter((r) => namesBuyer(narration, r.name));
  return hits.length === 1 ? { buyerId: hits[0].id, name: hits[0].name.trim() } : null;
}
