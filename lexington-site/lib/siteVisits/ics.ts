// The calendar file for a booked visit ("Add to my calendar" on the booking page, and attached to the emails), and
// the office's own calendar of every visit (15 Dec 2026). Pure.

import { createHmac, timingSafeEqual } from "node:crypto";

import { BOOKED_VIA, STATUS_LABEL, isVideoKind, localTimeLabel, slotStartMs, type VisitRow, type VisitStatus } from "./shared";

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 bytes are folded, as the calendar format asks. */
function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest, "utf8") > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut), "utf8") > 75) cut -= 1;
    out.push(rest.slice(0, cut));
    rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}

export function visitIcs({
  id,
  slot,
  location,
  description,
  url,
  title,
  nowMs = Date.now(),
}: {
  id: string;
  slot: string;
  location: string;
  description: string;
  url: string;
  /** The event name (a video tour says so); "Site visit: The Lexington" when none. */
  title?: string;
  nowMs?: number;
}): string {
  const summary = title || "Site visit: The Lexington";
  const start = slotStartMs(slot);
  if (start === null) throw new Error(`Not a visit time: ${slot}`);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//The Lexington//Site visits//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${id}@lexington.com.gh`,
    `DTSTAMP:${stamp(nowMs)}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(start + 3_600_000)}`,
    `SUMMARY:${escape(summary)}`,
    `LOCATION:${escape(location)}`,
    `DESCRIPTION:${escape(description)}`,
    `URL:${url}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(summary)}`,
    "TRIGGER:-PT2H",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n")
    .concat("\r\n");
}

// ---- the office's own calendar (15 Dec 2026) ---------------------------------------------------------------------

/**
 * The secret in the link Niko's calendar fetches the visits with: calendar apps can't sign in, so the link is the key.
 * Made from AUTH_SECRET, so it is never in the code. To shut an old link out, change "v1" here and subscribe again.
 */
export function calendarKey(secret: string): string {
  return createHmac("sha256", secret).update("office-visits-calendar:v1").digest("base64url").slice(0, 32);
}

export function calendarKeyOk(secret: string, key: string): boolean {
  if (typeof key !== "string" || key.length !== 32) return false;
  const a = Buffer.from(calendarKey(secret));
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

const OUTCOME: Partial<Record<VisitStatus, string>> = { came: "came", missed: "didn't come" };

/**
 * Niko's own calendar (15 Dec 2026, his words: "got a video tour booked for tomorrow, can you please have these
 * automatically added to my calendar"): every visit and video tour in one calendar his phone subscribes to once (the
 * site app's "Add to my calendar") and then fetches again by itself, so a booking appears on its own, a moved one
 * moves and a cancelled one goes. Written for him, not the visitor: who is coming, how to reach them, what they want.
 * Cancelled visits are left out; past ones say how they went.
 */
export function officeCalendarIcs({
  visits,
  address,
  appUrl,
  nowMs = Date.now(),
}: {
  visits: VisitRow[];
  /** Where site visits happen (Site settings' office address); "" leaves the place out. */
  address: string;
  /** The site app's visits page. */
  appUrl: string;
  nowMs?: number;
}): string {
  const events = visits.flatMap((x) => {
    const start = slotStartMs(x.slot);
    if (start === null || x.status === "cancelled") return [];
    const video = isVideoKind(x.kind);
    const people = x.people && x.people > 1 ? ` (${x.people} people)` : "";
    const outcome = OUTCOME[x.status];
    const summary = `${video ? "Video tour" : "Site visit"}: ${x.name}${people}${outcome ? ` (${outcome})` : ""}`;
    const theirs = video ? localTimeLabel(x.slot, x.tz) : "";
    const moved = x.moves > 0 ? `, moved ${x.moves === 1 ? "once" : `${x.moves} times`}` : "";
    const notes = [
      video ? `Video tour on WhatsApp: call ${x.name}${x.phone ? ` on ${x.phone}` : ""}.` : `${x.name} comes to see the site${people}.`,
      x.phone && !video ? `Phone: ${x.phone}` : "",
      x.email ? `Email: ${x.email}` : "",
      x.interest && x.interest !== "Not sure yet" ? `Interested in: ${x.interest}` : "",
      x.note ? `Their note: ${x.note}` : "",
      theirs ? `Their time: ${theirs}` : "",
      `Booked ${BOOKED_VIA[x.source] ?? "by the office"}${moved}.`,
      outcome ? `Marked: ${STATUS_LABEL[x.status]}` : "",
      `Site app: ${appUrl}`,
    ].filter(Boolean);
    const place = video ? "WhatsApp video call" : address;
    return [
      "BEGIN:VEVENT",
      // Not the visitor's own file's UID (visitIcs): the same visit in both calendars must stay two events.
      `UID:${x.id}.office@lexington.com.gh`,
      `DTSTAMP:${stamp(nowMs)}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(start + 3_600_000)}`,
      `SEQUENCE:${Math.max(0, Math.floor(x.moves || 0))}`,
      `SUMMARY:${escape(summary)}`,
      ...(place ? [`LOCATION:${escape(place)}`] : []),
      `DESCRIPTION:${escape(notes.join("\n"))}`,
      `URL:${appUrl}`,
      "STATUS:CONFIRMED",
      ...(x.status === "booked" && start > nowMs
        ? ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escape(summary)}`, "TRIGGER:-PT1H", "END:VALARM"]
        : []),
      "END:VEVENT",
    ];
  });
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//The Lexington//Office visits calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Lexington visits",
    "X-WR-CALDESC:Site visits and video tours booked at The Lexington",
    // How often a calendar app should fetch it again (Apple's and Outlook's own word for it, then the standard one).
    "X-PUBLISHED-TTL:PT15M",
    "REFRESH-INTERVAL;VALUE=DURATION:PT15M",
    ...events,
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n")
    .concat("\r\n");
}
