import { monthPackFor } from "@/lib/filings/server";
import { errorResponse, requireTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET /api/filings/pack?month=2027-01: the month-end pack (lib/filings/pack.ts), a PDF. Tax & filings' users only. */
export async function GET(request: Request): Promise<Response> {
  try {
    await requireTodoUser(true, "filings");
    const { pdf, name } = await monthPackFor(new URL(request.url).searchParams.get("month"));
    return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
