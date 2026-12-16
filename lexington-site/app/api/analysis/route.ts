import { analysisData } from "@/lib/analysis/server";
import { lastWritten } from "@/lib/analysis/reviewStore";
import { writeReview } from "@/lib/analysis/weekly";
import { errorResponse, readJson, requireTodoUser, TodoError } from "@/lib/todo/server";

export const dynamic = "force-dynamic";
// Writing a new review (POST) can take a minute or two; reading (GET) is quick.
export const maxDuration = 300;

/** GET /api/analysis: how the money's going, and every material bought, counted (lib/analysis). The office only. */
export async function GET(): Promise<Response> {
  try {
    await requireTodoUser(true, "analysis");
    return Response.json(await analysisData(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * POST /api/analysis { action: "review" } (3 Dec 2026): "Write a new one now": Claude's review written again from the
 * books as they are (lib/analysis/weekly.ts, the same as Monday's). Answers { review }. The office only.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    await requireTodoUser(true, "analysis");
    const body = await readJson(request);
    if (body.action !== "review") throw new TodoError(400, "Nothing to do.");
    // One at a time: a second tap just after one was written gets that one.
    const last = await lastWritten().catch(() => null);
    if (last && Date.now() - Date.parse(last.createdAt) < 3 * 60_000) throw new TodoError(429, "A new one was written a moment ago: it's on the screen.");
    const result = await writeReview("asked");
    if (!result.ok) throw new TodoError(502, `It couldn't be written: ${result.error}`);
    return Response.json({ review: result.review, dropped: result.dropped.length });
  } catch (error) {
    return errorResponse(error);
  }
}
