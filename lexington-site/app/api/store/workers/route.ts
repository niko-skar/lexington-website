import { storeWorkers } from "@/lib/store/workers";
import { errorResponse, requireTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/store/workers: the roll call's workers still working there, to pick who takes things out of the store
 * (names, nicknames and trades only). Asked for when the store opens and again before a pick when it's old, not with
 * the store's own look every few seconds.
 */
export async function GET(): Promise<Response> {
  try {
    await requireTodoUser(false, "store");
    return Response.json({ workers: await storeWorkers() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
