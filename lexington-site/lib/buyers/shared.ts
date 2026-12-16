// Buyer payments in the site app (/todo/buyers), the office only. Niko, 30 Oct 2026: "in this system i should also
// be able to log buyer payments that automatically makes a receipt and emails it to them and updates their buyer
// portal at the same time". A payment goes onto the buyer's account (what their portal shows), gets its receipt
// number (LEX-0001...), and the receipt PDF is emailed to them there and then (lib/receipts). Contract prices
// and balances are in US dollars; a payment in cedis carries the rate used that day.

export const BUYER_METHODS = [
  { value: "bank-transfer", label: "Bank transfer" },
  { value: "momo", label: "MoMo" },
  { value: "cash", label: "Cash" },
] as const;
export type BuyerMethod = (typeof BUYER_METHODS)[number]["value"];

export const MAX_NOTE = 140;

// Money in from a buyer is written "Dr. Michael E. Gyasi (buyer)": the books hold it in Customer Deposits, never as
// Leo's money (Niko, 4 Nov 2026; lib/quickbooks/feed.ts).
export const BUYER_MARK = "(buyer)";

const TITLES = new Set(["DR", "MR", "MRS", "MS", "MISS", "PROF", "REV", "HON", "AND"]);

/**
 * Whether a bank text's narration ("INSTANT TRANSFER IFO, Property part payment BY MICHAEL EKUOBA-GYASI") names this
 * buyer: two of the names on their account as whole words (titles and initials aside), or the only one there is.
 */
export function namesBuyer(narration: string, buyerName: string): boolean {
  const said = ` ${narration.toUpperCase().replace(/[^A-Z]+/g, " ")} `;
  const names = [...new Set(buyerName.toUpperCase().split(/[^A-Z]+/).filter((w) => w.length > 2 && !TITLES.has(w)))];
  if (names.length === 0) return false;
  return names.filter((w) => said.includes(` ${w} `)).length >= Math.min(2, names.length);
}

export interface BuyerPaymentRow {
  key: string;
  amount: number;
  currency: "GHS" | "USD";
  /** GH₵ per US$ that day (cedi payments). */
  exchangeRate: number | null;
  date: string | null;
  method: string | null;
  note: string | null;
  /** What it counts for in US dollars (null: a cedi payment without its rate). */
  usd: number | null;
  /** LEX-0001 once numbered. */
  receipt: string | null;
  emailedAt: string | null;
  emailedTo: string | null;
  emailError: string | null;
  /** A receipt that isn't emailed: from before the emails went out by themselves, or a buyer with no email. */
  noEmail: boolean;
  /** The money in (IN-0001) in the expenses that is this payment, once tied. */
  entry: { id: string; ref: string | null } | null;
  /** It carries the company's VAT (lib/filings/shared.ts paymentHasVat): its receipt shows the tax, and GRA's E-VAT invoice is needed. */
  vat: boolean;
  /** That E-VAT invoice's number, once typed (it's on the receipt). */
  evat: string | null;
}

/**
 * From the switch-over (Niko, 3 Dec 2026: "let's build them"), each buyer's ID and where their money comes from are
 * written down once (the anti-money-laundering rules for property sellers), and the money comes through the bank, never
 * in cash. Kept apart from the buyer's account (the portal never shows it): the office only.
 */
export const KYC_ID_TYPES = [
  { value: "ghana-card", label: "Ghana Card" },
  { value: "passport", label: "Passport" },
  { value: "other", label: "Other ID" },
] as const;
export type KycIdType = (typeof KYC_ID_TYPES)[number]["value"];
export const KYC_SOURCES = [
  { value: "salary", label: "Salary" },
  { value: "business", label: "Own business" },
  { value: "savings", label: "Savings" },
  { value: "property", label: "Sale of property or land" },
  { value: "loan", label: "Loan or mortgage" },
  { value: "family", label: "Family" },
  { value: "other", label: "Other" },
] as const;
export type KycSource = (typeof KYC_SOURCES)[number]["value"];
export const MAX_KYC_NOTE = 200;
export const MAX_ID_NUMBER = 30;

export interface BuyerKyc {
  idType: KycIdType;
  idNumber: string;
  source: KycSource;
  note: string | null;
  /** Who wrote it down, and when. */
  by: string;
  at: string;
}
export const kycIdLabel = (t: string) => KYC_ID_TYPES.find((x) => x.value === t)?.label ?? "ID";
export const kycSourceLabel = (t: string) => KYC_SOURCES.find((x) => x.value === t)?.label ?? "Other";

/** An E-VAT invoice number as typed: null for none, undefined when it isn't one (letters, figures, - / . only). */
export function cleanEvat(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const v = value.trim().replace(/\s+/g, " ");
  if (!v) return null;
  return /^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,39}$/.test(v) ? v : undefined;
}

/**
 * Money in tied to a buyer's payment (Niko, 3 Dec 2026: "this money in was for a buyer but i can't attribute it to the
 * buyer and have it log the payment against the buyer and then email them the receipt"). From the money in, a new
 * payment is logged (receipt emailed) or one already on their page is picked; a payment logged in Buyers takes the
 * money in that already names the buyer by itself. Payments a money in can be: in cedis for the same amount, or in
 * dollars (any amount), within this many days of it, and not tied to another money in.
 */
export const TIE_DAYS = 10;

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000);
export const daysApart = (a: string, b: string) => Math.abs(dayNumber(a) - dayNumber(b));

export function paymentsFor(buyer: Pick<BuyerRow, "payments">, entry: { id: string; amount: number; date: string }): BuyerPaymentRow[] {
  return buyer.payments.filter(
    (p) =>
      (!p.entry || p.entry.id === entry.id) &&
      !!p.date &&
      daysApart(p.date, entry.date) <= TIE_DAYS &&
      (p.currency === "USD" || Math.abs(p.amount - entry.amount) < 0.005)
  );
}

/** The one buyer a money in's words name ("Dr. Jane Q. Doe (buyer)", the bank's "... BY JANE DOE-SMITH"), or null. */
export function buyerNamedBy<T extends Pick<BuyerRow, "name">>(words: string, buyers: readonly T[]): T | null {
  const hits = buyers.filter((b) => namesBuyer(words, b.name));
  return hits.length === 1 ? hits[0] : null;
}

/** How a money in came, as a buyer's payment method. */
export const methodOfEntry = (method: string | null | undefined): BuyerMethod => (method === "MoMo" ? "momo" : method === "Cash" ? "cash" : "bank-transfer");

/** "Dr. Jane Q. Doe (buyer)": who a buyer's money in is from, as the books want it (lib/quickbooks/feed.ts). */
export const buyerFrom = (name: string) => `${name.trim().slice(0, 70)} ${BUYER_MARK}`;

/**
 * A buyer's login is their email address, or a username when they have none (Niko, 11 Nov 2026: "open up his
 * account without an email just username"). Nothing can be emailed to a username: their receipts are made and kept
 * for the office to send.
 */
export const isEmail = (login: string | null | undefined): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((login ?? "").trim());
/** 3 to 30 lowercase letters, digits, dots, dashes or underscores, starting with a letter or digit (as a site login's). */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
/** An email address or a username, as typed into a login field (compared lowercase). */
export const isLogin = (login: string): boolean => (login.includes("@") ? isEmail(login) : USERNAME_RE.test(login));

export interface BuyerRow {
  id: string;
  name: string;
  email: string;
  unit: string | null;
  priceUSD: number;
  listPriceUSD: number | null;
  paidUSD: number;
  /** Cedi payments without a rate (they can't be counted in dollars). */
  missingRate: number;
  balanceUSD: number;
  /** Newest first. */
  payments: BuyerPaymentRow[];
  /** Their ID and where their money comes from, once written down. */
  kyc: BuyerKyc | null;
}

export interface BuyersData {
  buyers: BuyerRow[];
  /** The cedi rate used last (to start the next cedi payment with). */
  lastRate: number | null;
  /** Tax & filings' dates, as Buyers uses them (missing on a page saved before they were). */
  tax?: BuyersTax;
}

export interface BuyersTax {
  /** The switch-over day (YYYY-MM-DD): from it no cash, and every buyer's ID and source of money written down. */
  from: string | null;
  /** The company's VAT from this day, and buyers set by hand (lib/filings/shared.ts paymentHasVat). */
  vatFrom: string | null;
  vatBuyers: Record<string, boolean>;
}

/** "US$ 130,900", or "US$ 1,438.60" when there are cents. */
export const usd = (n: number) => {
  const cents = Math.abs(Math.round(n * 100)) % 100 !== 0;
  return `US$ ${n.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
};
export const paymentText = (p: Pick<BuyerPaymentRow, "amount" | "currency">) =>
  `${p.currency === "USD" ? "US$" : "GH₵"} ${p.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
