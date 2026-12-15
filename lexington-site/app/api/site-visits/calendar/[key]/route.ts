import { officeCalendar, officeCalendarKeyOk } from "@/lib/siteVisits/store";

export const dynamic = "force-dynamic";

/**
 * GET /api/site-visits/calendar/<key>: the office's own calendar of visits and video tours (15 Dec 2026, Niko: "can
 * you please have these automatically added to my calendar"). His phone subscribes once and fetches it again by
 * itself; calendar apps can't sign in, so the secret in the link is the key (lib/siteVisits/ics.ts calendarKey).
 * A wrong key gets a plain "Not found", like any page that isn't there.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }): Promise<Response> {
  try {
    const { key } = await params;
    if (!officeCalendarKeyOk(key.replace(/\.ics$/i, ""))) return new Response("Not found", { status: 404 });
    return new Response(await officeCalendar(), {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": 'inline; filename="Lexington-visits.ics"',
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (error) {
    console.error("[visits] calendar failed:", error instanceof Error ? error.message : error);
    // A calendar app keeps what it already has when a fetch fails, and tries again later.
    return new Response("Try again later", { status: 503, headers: { "Retry-After": "900" } });
  }
}
