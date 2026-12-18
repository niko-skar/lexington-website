import { after } from "next/server";

import { restartAccount } from "@/lib/expenses/bankAccounts";
import { allocateCredit, putAside } from "@/lib/expenses/bankWaiting";
import { syncExpense } from "@/lib/expenses/sheet";
import { feedExpense } from "@/lib/quickbooks/feed";
import { errorResponse, readJson, requireTodoUser, TodoError } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/expenses/bank-waiting { id, action }: saying what a bank text waiting in the app was (lib/expenses/
 * bankWaiting.ts). "leo" / "buyer": a money in filed in one tap as Leo's money or the named buyer's payment (then off to
 * the Google Sheet and QuickBooks); "dismiss" / "restore": not for the books (his own transfer, cash taken out), or back
 * on the list. { account, action: "restart" }: count that account again from its latest balance. The office only.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireTodoUser(true, "expenses");
    const body = await readJson(request);
    if (body.action === "leo" || body.action === "buyer") {
      const expense = await allocateCredit(me, body.id, body.action);
      after(() => syncExpense(expense.id));
      after(() => feedExpense(expense.id));
      return Response.json({ expense }, { status: 201 });
    }
    if (body.action === "dismiss" || body.action === "restore") {
      await putAside(body.id, body.action === "restore");
      return Response.json({ ok: true });
    }
    if (body.action === "restart") {
      await restartAccount(me, body.account);
      return Response.json({ ok: true });
    }
    throw new TodoError(400, "That button isn't known.");
  } catch (error) {
    return errorResponse(error);
  }
}
