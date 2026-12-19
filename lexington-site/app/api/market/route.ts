import { marketData } from "@/lib/market/server";
import { errorResponse, requireTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";

/** GET /api/market: The Lexington next to the other new buildings for sale in Accra (lib/market). The office only. */
export async function GET(): Promise<Response> {
  try {
    await requireTodoUser(true, "market");
    return Response.json(await marketData(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
