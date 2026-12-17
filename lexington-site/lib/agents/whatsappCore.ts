// The first WhatsApp to a Facebook / Instagram lead form entry (Niko, 26 Nov 2026: "we can do the api ourselves ... just
// have to go out an get a new sim"). The Lexington's own WhatsApp number runs on Meta's WhatsApp Cloud API (no phone app):
// a few minutes after a form entry, once its email reply has been decided, the number sends one message Meta approved in
// advance (a template), and when they answer, the chat assistant takes over (lib/agents/chat.ts) as on Messenger.
// Pure, so every rule is tested on its own.

import { internationalDigits } from "@/lib/format";

export type WhatsAppMode = "off" | "on";

/** WHATSAPP_FIRST_MESSAGE=on switches the first message on; anything else leaves it off. */
export function whatsAppModeOf(setting: string | undefined): WhatsAppMode {
  return (setting ?? "").trim().toLowerCase() === "on" ? "on" : "off";
}

/**
 * The templates Meta approved (WhatsApp Manager), their language, and the words they say (kept with the chat). Niko, 17 Dec
 * 2026: "these first chats are a bit dry, maybe add a photo of the building": the first message now opens with a picture
 * of the building (PICTURE_TEMPLATE, the same words under it). Meta approved that one as an advert (MARKETING), so it goes
 * only where WhatsApp delivers adverts (pictureAllowedFor). The words-only template (a plain reply, UTILITY) goes to US
 * numbers, and to anyone WhatsApp refuses or holds back the picture one from, so a lead never goes without the message.
 */
export const PICTURE_TEMPLATE = "lexington_enquiry_photo";
export const PLAIN_TEMPLATE = "lexington_enquiry_reply";
export const DEFAULT_TEMPLATE = PICTURE_TEMPLATE;
export const DEFAULT_TEMPLATE_LANG = "en";

/**
 * The picture at the top of the first message: the approved 8-storey front render (3 Dec 2026), cropped to WhatsApp's
 * 1.91:1 header shape, labelled "Illustrative render" like the ads. A file of the website's (public/whatsapp), which
 * WhatsApp fetches when it sends. A new picture gets a new file name, so nothing old is served from a cache.
 */
export const FIRST_PICTURE_PATH = "/whatsapp/the-lexington-front.jpg";

/** Whether a template has the picture at its top (its request must then carry the picture, or Meta refuses it). */
export function hasPicture(template: string): boolean {
  return template === PICTURE_TEMPLATE;
}

/**
 * Whether WhatsApp refused the picture template itself, so the words-only one is sent at once instead. Pure.
 * 132001: no such template (not approved yet); 132000 / 132012 / 131008 / 131009: its parts don't match what was approved;
 * 132015 / 132016: paused or switched off by WhatsApp (poor ratings); 131053: the picture couldn't be fetched.
 */
export function pictureTemplateRefused(error: string | undefined): boolean {
  return /\((?:132000|132001|132012|132015|132016|131008|131009|131053)\)/.test(error ?? "");
}

/**
 * Whether the first message may carry the picture to this number. Meta approved the picture one as an advert (category
 * MARKETING, 17 Dec 2026: the same words without the picture passed as a plain reply), and WhatsApp delivers no adverts
 * to US numbers, so +1 numbers (the USA, and Canada, which shares the code) get the words-only one. Niko, 17 Dec 2026:
 * "yes do the picture outside the US". Pure.
 */
export function pictureAllowedFor(to: string): boolean {
  return /^[2-9]/.test(to);
}

/**
 * Whether WhatsApp held back the picture one after it left, while the words-only one (a plain reply) would still reach
 * them: WhatsApp limits how many adverts one person gets from all businesses (131049), they stopped adverts from
 * businesses (131050), or the picture or the template failed (as above). The words-only one then goes at once. Pure.
 */
export function plainMayGetThrough(error: string | undefined): boolean {
  return /\((?:131049|131050)\)/.test(error ?? "") || pictureTemplateRefused(error);
}

/** How long to wait before looking a second time for the prospect a held-back report is about (see recordWhatsAppStatuses). */
export const HELD_BACK_RECHECK_MS = 5_000;

/** Why WhatsApp held back the picture one, in plain words for the record's note. Pure. */
export function heldBackWords(error: string | undefined): string {
  const e = error ?? "";
  if (/\(131049\)/.test(e)) return "WhatsApp limits how many adverts one person gets from businesses";
  if (/\(131050\)/.test(e)) return "they have stopped adverts from businesses";
  return failureWords(e);
}

export function templateWords(first: string): string {
  // His own words (26 Nov 2026); Meta took them as a utility message, so US (+1) numbers get it too.
  return `Hi ${first}, we received your enquiry about The Lexington Apartments, which unit are you looking at?`;
}

/**
 * The name to greet them by: the first word of what they typed, written the usual way ("REDEEMER" and "redeemer" become
 * "Redeemer"), or "there" when nothing usable was typed (an initial, digits, an email address).
 */
export function greetingName(name: string | null | undefined): string {
  const word = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!/^[\p{L}][\p{L}'’-]{1,29}$/u.test(word)) return "there";
  // Two capitals are initials ("GK"), kept as they are written (14 Dec 2026: "Hi Gk" read like a typo).
  if (/^\p{Lu}{2}$/u.test(word)) return word;
  return word
    .split("-")
    .map((part) => (part ? part[0].toLocaleUpperCase("en") + part.slice(1).toLocaleLowerCase("en") : part))
    .join("-");
}

/** Their number as WhatsApp wants it (country code, no "+"), or "" when it can't be one. */
export function whatsAppNumber(phone: string | null | undefined): string {
  const digits = internationalDigits(phone ?? "");
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : "";
}

export interface FirstWhatsAppLead {
  _createdAt?: string;
  phone?: string | null;
  metaLeadId?: string | null;
  metaInboxUrl?: string | null;
  chatThread?: string | null;
  stage?: string | null;
  /** Its email reply: written (waiting for Niko), sent (by itself or by him), or put aside. */
  replyDraft?: { status?: string; sentVia?: string } | null;
  whatsappFirst?: { status?: string; attempts?: number; picture?: boolean } | null;
  /** A budget below every home: the price list by email and nothing else (14 Dec 2026). */
  priceListOnly?: { at?: string } | null;
}

/** How long after the form entry the first WhatsApp may still go (older entries are left to Niko). */
export const FIRST_WITHIN_HOURS = 72;
/** A send that failed for a passing reason (Meta busy, no connection) is tried again, this many times in all. */
export const MAX_ATTEMPTS = 3;

/**
 * Where the first WhatsApp's window starts: three days back, or further back when WHATSAPP_FIRST_SINCE names an earlier
 * date (a one-off catch-up, Niko, 14 Dec 2026: "the form ads now you need to email them and whatsapp them to follow up"),
 * so the form entries since then that only got the email get it too. Pure.
 */
export function firstWindowStart(nowMs: number, since?: string | null): number {
  const usual = nowMs - FIRST_WITHIN_HOURS * 3_600_000;
  const from = Date.parse(since?.trim() ?? "");
  return Number.isFinite(from) && from < usual ? from : usual;
}

/**
 * Whether this prospect gets the first WhatsApp now. Pure.
 * - Only a lead form entry (metaLeadId) with a number that can be a WhatsApp number, from the last three days.
 * - Never one already in a chat (Messenger, Instagram, or WhatsApp with us), nor one that already had it (sent, or
 *   failed for good).
 * - Only once its email reply has been decided, so the two never race: still New with the suggested reply waiting for
 *   Niko, or Contacted by that email (sent by itself or by him). Not when he put the reply aside ("I answered another
 *   way"), sent it on WhatsApp from his phone, or the prospect moved on.
 */
export function mayWhatsAppFirst(lead: FirstWhatsAppLead, nowMs: number, fromMs = nowMs - FIRST_WITHIN_HOURS * 3_600_000): boolean {
  if (!lead.metaLeadId || !whatsAppNumber(lead.phone)) return false;
  if (lead.chatThread || lead.metaInboxUrl) return false;
  // A budget below every home gets the price list and nothing else (Niko, 14 Dec 2026).
  if (lead.priceListOnly) return false;
  const first = lead.whatsappFirst;
  if (first && !(first.status === "retry" && (first.attempts ?? 0) < MAX_ATTEMPTS)) return false;
  const draft = lead.replyDraft;
  if (!draft) return false;
  const stage = lead.stage ?? "new";
  const emailed = draft.status === "sent" && (draft.sentVia === "auto-email" || draft.sentVia === "email");
  if (!((stage === "new" && draft.status === "draft") || (stage === "contacted" && emailed))) return false;
  const created = Date.parse(lead._createdAt ?? "");
  return Number.isFinite(created) && created >= fromMs;
}

/** Their "Where do you live?" answer on the form, or "". */
export function whereTheyLive(answers: Array<{ question?: string; answer?: string }> | null | undefined): string {
  return (answers ?? []).find((a) => /where do you live/i.test(a.question ?? ""))?.answer?.trim() ?? "";
}

/**
 * Whether a first message may go at this hour: in their daytime. Ghana (GMT): 07:00-21:00. The USA and Canada: 13:00-
 * 01:00 GMT (8 am-8 pm on the east coast). Anywhere else: Ghana's hours. A form filled in at night gets its WhatsApp the
 * next morning. Pure.
 */
export function daytimeFor(where: string, nowMs: number): boolean {
  const hour = new Date(nowMs).getUTCHours();
  if (/usa|united states|america|canada/i.test(where)) return hour >= 13 || hour < 1;
  return hour >= 7 && hour < 21;
}

/**
 * The request that sends the template (WhatsApp Cloud API, POST /{phone-number-id}/messages), with the picture at its top
 * when one is given (its web address: WhatsApp fetches it). Pure.
 */
export function templateRequest(to: string, template: string, lang: string, first: string, picture?: string | null): Record<string, unknown> {
  const body = { type: "body", parameters: [{ type: "text", text: first }] };
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: template,
      language: { code: lang },
      components: picture ? [{ type: "header", parameters: [{ type: "image", image: { link: picture } }] }, body] : [body],
    },
  };
}

/** WhatsApp lets a business write freely only within 24 hours of the person's last message; after that, a template only. */
export const REPLY_WINDOW_HOURS = 24;

export function replyWindowOpen(lastTheirsAt: string | null | undefined, nowMs: number): boolean {
  const at = Date.parse(lastTheirsAt ?? "");
  return Number.isFinite(at) && nowMs - at < REPLY_WINDOW_HOURS * 3_600_000;
}

/** A delivery report from WhatsApp about a message we sent. */
export interface WhatsAppStatus {
  mid: string;
  status: string;
  to: string;
  error?: string;
}

/** The delivery reports in one webhook delivery (sent, delivered, read, failed). Pure. */
export function parseStatuses(body: unknown): WhatsAppStatus[] {
  const b = body as { object?: string; entry?: Array<{ changes?: Array<{ field?: string; value?: Record<string, unknown> }> }> } | null;
  if (!b || b.object !== "whatsapp_business_account" || !Array.isArray(b.entry)) return [];
  const out: WhatsAppStatus[] = [];
  for (const entry of b.entry) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "messages") continue;
      type Raw = { id?: string; status?: string; recipient_id?: string; errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }> };
      for (const s of (change.value?.statuses as Raw[] | undefined) ?? []) {
        if (!s.id || !s.status) continue;
        const e = s.errors?.[0];
        const error = e ? [e.code ? `(${e.code})` : "", e.title ?? e.message ?? "", e.error_data?.details ?? ""].filter(Boolean).join(" ").trim() : "";
        out.push({ mid: s.id, status: s.status, to: s.recipient_id ?? "", ...(error && { error }) });
      }
    }
  }
  return out;
}

/** What a failed first message means, in plain words for the CRM note. Pure. */
export function failureWords(error: string | undefined): string {
  const e = error ?? "";
  if (/131026|undeliverable|not.*whatsapp/i.test(e)) return "their number doesn't seem to be on WhatsApp";
  if (/131049|ecosystem|healthy/i.test(e)) return "WhatsApp held it back (it limits how many business messages one person gets)";
  if (/131047|24 hours|re-engagement/i.test(e)) return "more than 24 hours since their last message";
  if (/131050|stopped|opt/i.test(e)) return "they have stopped messages from businesses";
  if (/132001|template.*(not exist|does not exist)|132000/i.test(e)) return "the template isn't approved yet";
  if (/132015|132016|paused|disabled/i.test(e)) return "WhatsApp has paused the template (too many people blocked or reported it)";
  if (/131053|media upload/i.test(e)) return "WhatsApp couldn't fetch the picture of the building";
  if (/131030|allowed list|recipient.*list/i.test(e)) return "the test number can only message its five test numbers";
  if (/133010|not registered/i.test(e)) return "The Lexington's number isn't switched on yet (\"Switch on the number\" on the Connect page)";
  return e ? `WhatsApp said: ${e}` : "WhatsApp didn't say why";
}

/** Why switching the number on (Meta's "register") failed, in plain words for the Connect page. Pure. */
export function registerFailureWords(error: string | undefined): string {
  const e = error ?? "";
  if (/133005|pin mismatch/i.test(e)) return "the number already has a PIN and those 6 digits aren't it";
  if (/133008|133009|too many|too fast/i.test(e)) return "too many PIN tries: wait a few hours and try again";
  if (/133015|wait a few minutes/i.test(e)) return "Meta asks to wait a few minutes before trying again";
  if (/133016|rate limit/i.test(e)) return "Meta's limit of 10 tries in 3 days is used up: try again in 3 days";
  if (/133006|re-?verif/i.test(e)) return "Meta wants the number verified again first (a code by text or call, in WhatsApp Manager)";
  if (/\((?:10|200)\)|permission/i.test(e)) {
    return "the website's key isn't allowed to do this: in Business Settings, System users, Lexington CRM, give it full control of the WhatsApp account";
  }
  return e ? `WhatsApp said: ${e}` : "WhatsApp didn't say why";
}
