import { officeCalendarUrl } from "@/lib/siteVisits/store";
import { errorResponse, requireTodoUser } from "@/lib/todo/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/site-visits/calendar: the link to the office's own calendar of visits (15 Dec 2026), for the site app's
 * "Add to my calendar". The office only: the link shows every visitor's name and number without a login.
 */
export async function GET(): Promise<Response> {
  try {
    await requireTodoUser(true, "visits");
    return Response.json({ url: officeCalendarUrl() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
