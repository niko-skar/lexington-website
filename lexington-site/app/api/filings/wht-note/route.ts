import { whtNoteFor } from "@/lib/filings/server";
import { errorResponse, requireTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET /api/filings/wht-note?month=2027-01&supplier=<their key>&kind=goods: the supplier's statement of the tax kept back that month (PDF). */
export async function GET(request: Request): Promise<Response> {
  try {
    await requireTodoUser(true, "filings");
    const url = new URL(request.url);
    const { pdf, name } = await whtNoteFor(url.searchParams.get("month"), url.searchParams.get("supplier"), url.searchParams.get("kind"));
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "")}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
