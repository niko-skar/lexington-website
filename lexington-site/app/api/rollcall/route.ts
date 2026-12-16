import { after } from "next/server";

import { payTaxRules } from "@/lib/filings/server";
import { cachedBookLists } from "@/lib/quickbooks/booksCache";
import { refreshBookLists } from "@/lib/quickbooks/feed";
import { photoBase, readRollcall, requireRollcallUser, rollcallMoved, writeRollcall } from "@/lib/rollcall/server";
import { ROLLCALL_PARTS, rollcallAccess } from "@/lib/rollcall/shared";
import { errorResponse, readJson } from "@/lib/todo/server";
import { PAGE_SECTIONS, sectionHref, sectionName } from "@/lib/todo/shared";

export const dynamic = "force-dynamic";

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * GET /api/rollcall?me=1: who is signed in and which parts of the roll call they open.
 * GET /api/rollcall[?since=<time>]: the records this login may see (all, or those changed since).
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const me = await requireRollcallUser();
    const params = new URL(request.url).searchParams;
    const headers = { "Cache-Control": "no-store" };
    if (params.get("me") === "1") {
      const sections = me.sections.filter((s) => (ROLLCALL_PARTS as readonly string[]).includes(s));
      // Not moved in yet: a note instead of an empty register (the Claude page is still the real one).
      const note = (await rollcallMoved())
        ? null
        : "The roll call is moving into this app on Sunday morning. Until then, keep marking and paying on the Site Roll Call page.";
      // Payday chooses where the week's wages go in QuickBooks: the books' locations (2 Nov 2026).
      const payday = rollcallAccess(me.sections).payday;
      const locations = payday ? (await cachedBookLists().catch(() => ({ locations: [] }))).locations.map((l) => l.name) : [];
      // From which pay week the workers' tax is kept back (the switch-over, Tax & filings: Niko, 3 Dec 2026).
      const tax = payday ? await payTaxRules().catch(() => null) : null;
      // Missing or a few hours old: read again from QuickBooks for next time.
      if (payday) after(() => refreshBookLists());
      // A laptop's rail: the app's other parts this login opens (2 Nov 2026).
      const links = PAGE_SECTIONS.filter((s) => me.sections.includes(s)).map((s) => ({ name: sectionName(s), href: sectionHref(s) }));
      return Response.json({ me: { id: me.id, name: me.name, kind: me.kind, sections }, cdn: photoBase(), note, locations, links, tax }, { headers });
    }
    const since = params.get("since");
    if (since && !ISO_RE.test(since)) return Response.json({ error: "Bad time." }, { status: 400 });
    return Response.json({ docs: await readRollcall(me, since) }, { headers });
  } catch (error) {
    return errorResponse(error);
  }
}

/** POST { path: "days/2026-11-02", op: "update" | "set", data }: saves one change (see writeRollcall). */
export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireRollcallUser();
    const body = await readJson(request);
    const doc = await writeRollcall(me, body.path, body.op === "set" ? "set" : "update", body.data);
    return Response.json({ doc });
  } catch (error) {
    return errorResponse(error);
  }
}
