import { changeFilings, supplierTax } from "@/lib/filings/server";
import { supplierKey } from "@/lib/filings/shared";
import { errorResponse, readJson, requireTodoUser, TodoError } from "@/lib/todo/server";

export const dynamic = "force-dynamic";

/**
 * POST /api/expenses/supplier-tax { supplier, type, tin, place? }: a supplier's withholding tax kind (null: the guess
 * from each expense), TIN and where their business is (GRA's schedule asks), changed from the expense form's "Tax to keep back" (they're Tax & filings' settings, the same as
 * its WHT sheet's Change). Answers with the switch-over and every supplier's, as the form uses them.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireTodoUser(true, "expenses");
    const body = await readJson(request);
    if (typeof body.supplier !== "string" || !body.supplier.trim()) throw new TodoError(400, "Type the supplier first.");
    await changeFilings(me, { action: "supplier", key: supplierKey(body.supplier), type: body.type ?? null, tin: body.tin ?? "", ...(body.place !== undefined ? { place: body.place } : {}) });
    return Response.json({ tax: await supplierTax() });
  } catch (error) {
    return errorResponse(error);
  }
}
