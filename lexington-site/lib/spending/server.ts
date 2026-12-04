import "server-only";

import { listExpenses } from "@/lib/expenses/server";
import { FLOORS, taxPaidLabel, type Expense } from "@/lib/expenses/shared";
import { monthName } from "@/lib/filings/shared";
import { areasWith } from "@/lib/quickbooks/books";
import { cachedBookLists } from "@/lib/quickbooks/booksCache";
import { catchUpCard } from "@/lib/quickbooks/catchup";
import { cachedHistory, historyStatus } from "@/lib/quickbooks/history";
import { loadConnection } from "@/lib/quickbooks/store";
import { cachedVendors } from "@/lib/quickbooks/vendors";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { EXPENSE_PREFIX } from "@/lib/site/ids";
import { ghanaDay } from "@/lib/store/shared";
import { listBills } from "@/lib/suppliers/server";
import { supplierKey } from "@/lib/suppliers/shared";
import { costOf, floorName, meantDate, type QboTxn, type SpendEntry, type SpendingData } from "./shared";

// The spending (lib/spending/shared.ts says what and why): QuickBooks' transactions as read (lib/quickbooks/history.ts),
// and the site app's own that aren't in QuickBooks yet: its company expenses (Site and Event) never sent (before the
// feed's start date, or waiting), and its suppliers' bills not in yet. An app entry already in QuickBooks is left to
// QuickBooks' copy, so nothing counts twice. Money in, and House and Niko entries, aren't the company's spending.

/** A day typed long after the date it carries is a day and month swapped (8/2 typed as August the 2nd). */
const ODD_DAYS = 20;
const daysBetween = (a: string, b: string) => (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

function fromQbo(t: QboTxn, floors: readonly string[], billNames: ReadonlyMap<string, string>): SpendEntry {
  // A payment of the company's own taxes pays what the books hold as owed: like a bill payment, money out but no cost.
  const kind = t.type === "BillPayment" || t.taxOnly ? "payment" : t.type === "Bill" ? "bill" : t.total < 0 ? "credit" : "expense";
  const what = t.lines.map((l) => l.description).find(Boolean) ?? t.memo.replace(/^((?:EXP|IN|BILL)-\d{4,}) from the site app( · )?/, "");
  return {
    key: `qbo:${t.type}:${t.id}`,
    source: "qbo",
    kind,
    date: t.date,
    supplier: t.vendorName ?? t.payee ?? "",
    vendorId: t.vendorId,
    description: what.slice(0, 160),
    // The price, the tax kept back from the payment included (what the payment cost; the tax goes to GRA later).
    amount: t.taxOnly ? t.total : costOf(t),
    floor: floorName(t.location?.name, floors),
    lines: t.lines.map((l) => ({ amount: l.amount, cls: l.className })),
    ref: t.appRef ?? (t.doc || null),
    ...(t.created && t.date && daysBetween(t.date, t.created) > ODD_DAYS ? { odd: true, typed: t.created, meant: meantDate(t.date, t.created) } : {}),
    ...(t.type === "BillPayment" ? { pays: (t.paysBills ?? []).map((id) => billNames.get(id) ?? "a bill").join(", ") || "a bill" } : {}),
    ...(t.taxOnly ? { pays: `the tax owed (${t.taxOnly})` } : {}),
  };
}

/**
 * What the spending is read from: QuickBooks' transactions as read, and the app's company expenses (Site and Event)
 * and suppliers' bills not in QuickBooks yet (one already there is left to QuickBooks' copy). The analysis
 * (lib/analysis/server.ts) reads the same, line by line.
 */
export async function spendingSources() {
  const [txns, status, expenses, links, bills, vendors, books, conn] = await Promise.all([
    cachedHistory(),
    historyStatus(),
    listExpenses(),
    // Which app entries went into QuickBooks, and as what.
    getBuyersClient().fetch<{ id: string; txn: string }[]>(
      `*[_type == "siteExpense" && string::startsWith(_id, $prefix) && defined(qbo.txnId)]{ "id": _id, "txn": qbo.txnType + ":" + qbo.txnId }`,
      { prefix: EXPENSE_PREFIX }
    ),
    listBills(),
    cachedVendors(),
    cachedBookLists().catch(() => ({ classes: [], locations: [], fetchedAt: null })),
    loadConnection().catch(() => null),
  ]);
  const inBooks = new Set(txns.map((t) => `${t.type}:${t.id}`));
  const sentAs = new Map(links.map((l) => [l.id, l.txn]));
  const inQuickBooks = (x: Expense) => {
    const sent = sentAs.get(x.id);
    return !!sent && inBooks.has(sent);
  };
  return {
    txns,
    status,
    expenses,
    bills,
    vendors,
    floors: areasWith(FLOORS, books.locations),
    connected: conn?.status === "connected",
    /** The app's company expenses not in QuickBooks yet. */
    appOnly: expenses.filter((x) => x.kind === "expense" && (x.forWho === "Site" || x.forWho === "Event") && !inQuickBooks(x)),
    /** The app's suppliers' bills not in QuickBooks yet. */
    billsOnly: bills.filter((b) => !(b.qboTxnId && inBooks.has(`Bill:${b.qboTxnId}`))),
  };
}

/** Everything spent, QuickBooks' and the app's own not there yet, newest first. */
export async function spendingData(): Promise<SpendingData> {
  const { txns, status, bills, vendors, floors, connected, appOnly, billsOnly } = await spendingSources();
  // A bill by its app number (BILL-0003), else the supplier's invoice number.
  const billNames = new Map(txns.filter((t) => t.type === "Bill").map((t) => [t.id, t.appRef ?? (t.doc || "a bill")]));
  // A supplier's credit that only holds the tax kept back from a bill payment moved no money and is no cost.
  const entries: SpendEntry[] = txns.filter((t) => !(t.type === "VendorCredit" && t.taxOnly)).map((t) => fromQbo(t, floors, billNames));
  const appBillRefs = new Map(bills.map((b) => [b.id, b.appRef ?? "a bill"]));
  // A name typed in the app, as QuickBooks' supplier when it's one of theirs.
  const vendorByKey = new Map(vendors.vendors.flatMap((v) => [[supplierKey(v.name), v] as const, ...(v.company ? [[supplierKey(v.company), v] as const] : [])]));
  const vendorOf = (name: string) => (name.trim() ? (vendorByKey.get(supplierKey(name)) ?? null) : null);

  for (const x of appOnly) {
    const v = vendorOf(x.supplier);
    entries.push({
      key: `app:${x.id}`,
      source: "app",
      // A payment of a supplier's bill pays a cost the bill already holds; a payment of the company's own taxes pays
      // what's owed (the tax kept back was counted in the prices).
      kind: x.billId || x.taxPaid ? "payment" : "expense",
      date: x.date,
      supplier: v?.name ?? x.supplier.trim(),
      vendorId: v?.id ?? null,
      description: (x.description || x.material || "").slice(0, 160),
      amount: x.amount,
      floor: x.floor && x.floor !== "Whole building" ? x.floor : null,
      lines: x.billId || x.taxPaid ? [] : [{ amount: x.amount, cls: x.costClass?.name ?? null }],
      ref: x.ref ?? null,
      ...(x.billId ? { pays: appBillRefs.get(x.billId) ?? "a bill" } : {}),
      ...(x.taxPaid ? { pays: `${taxPaidLabel(x.taxPaid.form)}, ${monthName(x.taxPaid.month)}` } : {}),
    });
  }
  for (const b of billsOnly) {
    entries.push({
      key: `bill:${b.id}`,
      source: "app",
      kind: "bill",
      date: b.date,
      supplier: b.supplier,
      vendorId: b.vendorId,
      description: b.description,
      amount: b.amount,
      floor: b.floor && b.floor !== "Whole building" ? b.floor : null,
      lines: [{ amount: b.amount, cls: b.costClass?.name ?? null }],
      ref: b.appRef,
    });
  }
  entries.sort((a, b) => b.date.localeCompare(a.date) || a.key.localeCompare(b.key));
  return { entries, fetchedAt: status.fetchedAt, error: status.error, connected, today: ghanaDay(), catchUp: await catchUpCard() };
}

/** One supplier's whole record: everything with them in QuickBooks, and the app's own not there yet. */
export async function supplierHistory(vendorId: string): Promise<SpendEntry[]> {
  const data = await spendingData();
  return data.entries.filter((e) => e.vendorId === vendorId);
}
