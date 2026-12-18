import { putAside } from "@/lib/expenses/bankWaiting";
import { errorResponse, readJson, requireTodoUser, TodoError } from "@/lib/todo/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/expenses/bank-debit { id, action: "dismiss" | "restore" }: a bank text that isn't for the books, or back on
 * the list. Kept for an app still open from before /api/expenses/bank-waiting (which does this and more). The office only.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    await requireTodoUser(true, "expenses");
    const body = await readJson(request);
    if (body.action !== "dismiss" && body.action !== "restore") throw new TodoError(400, "That button isn't known.");
    await putAside(body.id, body.action === "restore");
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
