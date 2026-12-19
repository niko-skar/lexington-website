import { after } from "next/server";

import { bankAccountLines } from "@/lib/expenses/bankAccounts";
import { listWaiting, settleText, waitingFor, waitingText } from "@/lib/expenses/bankWaiting";
import { supplierTax } from "@/lib/filings/server";
import { createWithExtras, listExpenses, totalWithExtras } from "@/lib/expenses/server";
import { syncExpense } from "@/lib/expenses/sheet";
import { cachedBookLists } from "@/lib/quickbooks/booksCache";
import { cachedVendors } from "@/lib/quickbooks/vendors";
import { ghanaDay } from "@/lib/store/shared";
import { listBills } from "@/lib/suppliers/server";
import { openBillsOf } from "@/lib/suppliers/shared";
import { feedExpense, refreshBookLists } from "@/lib/quickbooks/feed";
import { errorResponse, readJson, requireTodoUser, TodoError } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/expenses: every expense and money in, the bank's texts waiting to be said what they were and each account's
 * balance, the bills still to pay and QuickBooks' supplier names. The office only.
 */
export async function GET(): Promise<Response> {
  try {
    await requireTodoUser(true, "expenses");
    const [expenses, pending, accounts, books, bills, vendors, tax] = await Promise.all([
      listExpenses(),
      listWaiting(),
      bankAccountLines().catch(() => []),
      cachedBookLists(),
      listBills(),
      cachedVendors(),
      supplierTax().catch(() => null),
    ]);
    // The QuickBooks classes and locations, read again when they're a few hours old (for next time).
    after(() => refreshBookLists());
    // The suppliers' bills still to pay ("Pays a bill?") and QuickBooks' supplier names (the form's suggestions), and
    // the switch-over with each supplier's tax kind and TIN (the form's "Tax to keep back").
    return Response.json(
      { expenses, pending, accounts, books, bills: openBillsOf(bills, expenses, ghanaDay()), vendors: vendors.vendors.map((v) => v.name), tax },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * POST /api/expenses: a new entry. A Material bought "into the store room" adds to its stock. Made from a bank text
 * waiting in the app ({ bankDebitId }: money out as an expense, money in as a money in), or typed for the same day and
 * amount as one: that text is done.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireTodoUser(true, "expenses");
    const body = await readJson(request);
    const inflow = body.kind === "inflow";
    const fromBank = body.bankDebitId ? await waitingText(body.bankDebitId) : null;
    if (fromBank && (fromBank.direction === "credit") !== inflow) {
      throw new TodoError(400, fromBank.direction === "credit" ? "That bank text is money in: save it as money in." : "That bank text is money out: save it as an expense.");
    }
    // The bank's text is for all that was paid: the entry and its other costs together.
    const text = fromBank ?? (await waitingFor(body.date, totalWithExtras(body), inflow ? "credit" : "debit"));
    const { expense, extras } = await createWithExtras(me, body, text ? { bank: text.note } : {});
    if (text) {
      await settleText(text, expense.id, fromBank ? "completed" : "matched").catch((error) =>
        console.error("[expenses] bank text not marked done:", error instanceof Error ? error.message : error)
      );
    }
    // Off to the Google Sheet and QuickBooks once the phone has its answer (the crons catch up any miss).
    for (const x of [expense, ...extras]) {
      after(() => syncExpense(x.id));
      after(() => feedExpense(x.id));
    }
    return Response.json({ expense, extras }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
