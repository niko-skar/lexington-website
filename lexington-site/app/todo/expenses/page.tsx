import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SiteApp } from "@/components/todo/SiteApp";
import { TodoSignIn } from "@/components/todo/TodoSignIn";
import { bankAccountLines } from "@/lib/expenses/bankAccounts";
import { listWaiting } from "@/lib/expenses/bankWaiting";
import { listExpenses } from "@/lib/expenses/server";
import { supplierTax } from "@/lib/filings/server";
import type { SupplierTax } from "@/lib/filings/shared";
import type { BookLists } from "@/lib/quickbooks/books";
import { cachedBookLists } from "@/lib/quickbooks/booksCache";
import { cachedVendors } from "@/lib/quickbooks/vendors";
import type { BankAccountLine, Expense, FromBank } from "@/lib/expenses/shared";
import type { OpenArrival } from "@/lib/store/deliveries";
import { getStore } from "@/lib/store/server";
import { ghanaDay } from "@/lib/store/shared";
import { listBills } from "@/lib/suppliers/server";
import { openBillsOf, type OpenBill } from "@/lib/suppliers/shared";
import type { StoreItem } from "@/lib/store/shared";
import { getTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Expenses | The Lexington" };

/** The expense log (the office only), moved here from the Claude page in Oct 2026. */
export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ open?: string; alert?: string; debit?: string }> }) {
  const me = await getTodoUser();
  if (!me) return <TodoSignIn next="/todo/expenses" />;
  if (me.kind !== "admin" || !me.sections.includes("expenses")) redirect("/todo");
  // A tap on a bank text's phone alert: /todo/expenses?open=<entry>&alert=<its alert>.
  const params = await searchParams;
  const openEntry = typeof params.open === "string" && /^expense-(live|dev)-[a-z0-9]{12,24}$/.test(params.open) ? params.open : undefined;
  const seenAlert = typeof params.alert === "string" && /^alert-(live|dev)-[a-f0-9]{12}$/.test(params.alert) ? params.alert : undefined;
  // A tap on a bank text's phone alert (money in or out): /todo/expenses?debit=<its text>&alert=<the alert>.
  const openDebit = typeof params.debit === "string" && /^banktext-(live|dev)-[a-f0-9]{12}$/.test(params.debit) ? params.debit : undefined;

  let expenses: Expense[] = [];
  let items: StoreItem[] = [];
  let arrivals: OpenArrival[] = [];
  let pending: FromBank[] = [];
  let accounts: BankAccountLine[] = [];
  let books: BookLists | undefined;
  let bills: OpenBill[] = [];
  let vendors: string[] = [];
  let tax: SupplierTax | null = null;
  let failed = false;
  try {
    const [x, store, debits, accountLines, lists, allBills, vendorList, taxSet] = await Promise.all([listExpenses(), getStore(me), listWaiting(), bankAccountLines().catch(() => []), cachedBookLists(), listBills(), cachedVendors(), supplierTax().catch(() => null)]);
    tax = taxSet;
    [expenses, items, pending, accounts, books] = [x, store.items, debits, accountLines, lists];
    arrivals = store.arrivals ?? [];
    bills = openBillsOf(allBills, x, ghanaDay());
    vendors = vendorList.vendors.map((v) => v.name);
  } catch (error) {
    console.error("[expenses] load failed:", error instanceof Error ? error.message : error);
    failed = true;
  }
  return <SiteApp me={me} section="expenses" initial={{ expenses: { expenses, items, arrivals, pending, accounts, books, bills, vendors, tax } }} openEntry={openEntry} openDebit={openDebit} seenAlert={seenAlert} startedOffline={failed} />;
}
