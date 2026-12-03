import { after } from "next/server";

import { listBuyers, logBuyerPayment, tieBuyerPayment, untieBuyerPayment } from "@/lib/buyers/payments";
import { getExpense } from "@/lib/expenses/server";
import { syncExpense } from "@/lib/expenses/sheet";
import { feedExpense } from "@/lib/quickbooks/feed";
import { errorResponse, readJson, requireTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET /api/buyers: every buyer, what they've paid and their receipts. The office only. */
export async function GET(): Promise<Response> {
  try {
    await requireTodoUser(true, "buyers");
    return Response.json(await listBuyers(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/** A money in that became (or stopped being) a buyer's payment: who it's from changed, so the sheet and QuickBooks follow. */
function follow(expenseId: string | null): void {
  if (!expenseId) return;
  after(() => syncExpense(expenseId));
  after(() => feedExpense(expenseId));
}

/**
 * POST /api/buyers
 * - { buyerId, amount, currency, exchangeRate, date, method, note, expenseId? }: a payment, its receipt emailed at once
 *   (with expenseId: logged from that money in, which becomes the payment);
 * - { action: "tie", expenseId, buyerId, key }: a payment already on their page is that money in;
 * - { action: "untie", expenseId }: the money in is no one's payment any more.
 * Answers with the buyers, and the money in as the expenses show it (`expense`) when one changed.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireTodoUser(true, "buyers");
    const body = await readJson(request);
    if (body.action === "tie" || body.action === "untie") {
      const { data, expenseId } = body.action === "tie" ? await tieBuyerPayment(body, me.name) : await untieBuyerPayment(body, me.name);
      follow(expenseId);
      return Response.json({ ...data, expense: await getExpense(expenseId) });
    }
    const { data, receipt, emailed, expenseId, tiedRef } = await logBuyerPayment(body, me.name);
    follow(expenseId);
    return Response.json({ ...data, receipt, emailed, tiedRef, expense: expenseId ? await getExpense(expenseId) : null }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
