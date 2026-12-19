import { OWNER_QUIET_HOURS, quietReason, type ChatThread } from "@/lib/agents/chatCore";
import { replyWindowOpen } from "@/lib/agents/whatsappCore";
import { slotLabel, type SlotKey } from "@/lib/siteVisits/shared";

/**
 * THE WHATSAPP PAGE (Niko, 15 Dec 2026: "i want to see all the chats that the new phone number is responding to, where
 * can i do that all in one place?", then "yes build it but only for whatsapp"). The Lexington's own WhatsApp number is on
 * Meta's Cloud API: no phone app, and Business Suite can't show it, so until then each chat was only in its prospect's
 * notes. Here every chat on that number is in one list, newest first, and opens like a chat in WhatsApp, with the box to
 * answer. Pure: the rows, the labels and the conversation as shown, so they can be tested. lib/whatsappChats.ts reads
 * the chats; app/api/whatsapp-chats answers the screens (components/crm/WhatsAppChats.tsx).
 */

export type ChatFrom = "them" | "agent" | "owner";

/** A message as kept in the chat's document (lib/agents/chatCore.ts ChatMessage), as much as the page needs. */
export interface KeptMessage {
  _key?: string;
  from: ChatFrom;
  text: string;
  at: string;
  cards?: string[] | null;
  link?: string | null;
  template?: boolean | null;
  /** The picture at the top of the first message after a lead form (its web address), when it went with one. */
  image?: string | null;
  /** Typed by a login of the app with Customers (its name); none when the office typed it. */
  by?: string | null;
}

/** One chat as the list reads it. */
export interface ThreadSummary {
  _id: string;
  senderId: string;
  name?: string | null;
  leadId?: string | null;
  leadName?: string | null;
  handedOver?: { at: string; reason?: string | null } | null;
  /** Someone of the team wrote in the chat: Kweku stays out until it's handed back (16 Dec 2026). */
  takenOver?: { at: string; by?: string | null } | null;
  optedOut?: boolean | null;
  seller?: string | null;
  /** Their first message came from a click-to-WhatsApp advert (Meta's "referral"). */
  fromAd?: boolean | null;
  first?: KeptMessage | null;
  last?: KeptMessage | null;
  lastTheirsAt?: string | null;
  lastAgentAt?: string | null;
  lastOwnerAt?: string | null;
  theirs?: number | null;
}

/** A site visit or video tour still to come, as the list reads it (lib/siteVisits). */
export interface ComingVisit {
  threadId?: string | null;
  leadId?: string | null;
  slot: string;
  kind?: string | null;
}

/** Where the chat started. */
export type Came = "form" | "ad" | "website" | "direct";

export interface ChatRow {
  id: string;
  name: string;
  /** Their number as WhatsApp shows it ("+233 24 000 0000"). */
  number: string;
  /** The same, digits only (calls, the search). */
  digits: string;
  leadId: string | null;
  came: Came;
  /** The newest message, in a line. */
  last: { from: ChatFrom; text: string; at: string } | null;
  lastTheirsAt: string | null;
  /** They have written at least once (not only our first message). */
  replied: boolean;
  /** Handed over to Niko and nobody has answered since: why. */
  needsYou: string | null;
  /** Someone of the team took the chat over (who: a login's name; none: the office): Kweku stays out until it's handed back. */
  takenOver: { by: string | null } | null;
  /** In a chat the team took over, they wrote after the team's last message: it waits for an answer (16 Dec 2026). */
  wroteBack: boolean;
  /** The assistant is out of this chat for good: they said stop, or they sell something. */
  closed: string | null;
  /** A site visit or video tour still to come ("Visit Tue 16 Dec at 10:00"). */
  visit: string | null;
}

/** Whether the assistant is answering at all: on, paused on the Connect page, or switched off (CHAT_AGENT=off). */
export type KwekuState = "on" | "paused" | "off";

export interface ChatListData {
  rows: ChatRow[];
  kweku: KwekuState;
  now: string;
}

/** A message as the conversation shows it. */
export interface ShownMessage {
  key: string;
  from: ChatFrom;
  /** Their words (empty when it was a photo, a voice note...). */
  text: string;
  /** What it was when it wasn't words ("Sent a photo"); WhatsApp's pictures and voice notes aren't kept here. */
  media: string | null;
  at: string;
  /** The homes sent as cards after it (unit numbers). */
  cards: string[];
  /** The website's list of the available homes, sent after the cards. */
  link: string | null;
  /** The first message after a lead form (WhatsApp's approved template), sent by itself. */
  template: boolean;
  /** The picture at its top (the building, 17 Dec 2026): a web address of the website's, or null. */
  image: string | null;
  /** Who typed it, when a login of the app did (none: the office). */
  by: string | null;
}

export interface ChatPageData {
  row: ChatRow;
  messages: ShownMessage[];
  /** WhatsApp lets The Lexington's number write only within 24 hours of their last message. */
  open: boolean;
  /** When that closes. */
  until: string | null;
  /** Why the assistant is staying out of this chat now, if it is. */
  quiet: Quiet | null;
  /** Kweku is writing an answer in this chat right now (its one-at-a-time lock is on). */
  writing: boolean;
  kweku: KwekuState;
  /** The advert's headline, when the chat came from one. */
  adHeadline: string | null;
  now: string;
}

/** "+233 24 000 0000" from WhatsApp's digits; other countries as "+<digits>" in groups. Pure. */
export function displayNumber(senderId: string): string {
  const d = senderId.replace(/\D/g, "");
  if (/^233\d{9}$/.test(d)) return `+233 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  if (/^1\d{10}$/.test(d)) return `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  if (/^44\d{10}$/.test(d)) return `+44 ${d.slice(2, 6)} ${d.slice(6)}`;
  return d ? `+${d}` : senderId;
}

const PLACEHOLDER = / contact$/i;

/** The name to show: the prospect's (the form's full name, or what they said in the chat), else WhatsApp's. Pure. */
export function chatName(t: Pick<ThreadSummary, "name" | "leadName" | "senderId">): string {
  const lead = t.leadName?.trim();
  if (lead && !PLACEHOLDER.test(lead)) return lead;
  const own = t.name?.trim();
  if (own && !PLACEHOLDER.test(own)) return own;
  return displayNumber(t.senderId);
}

const MEDIA: Record<string, string> = {
  image: "Sent a photo",
  audio: "Sent a voice note",
  voice: "Sent a voice note",
  video: "Sent a video",
  document: "Sent a document",
  sticker: "Sent a sticker",
  location: "Shared a location",
  contacts: "Shared a contact",
  reaction: "Reacted to a message",
};

/** A message that was a photo, a voice note... (kept as "[image]"): what it was, or null for words. Pure. */
export function mediaOf(text: string): string | null {
  const m = /^\[([a-z_]+)(?:,\s*[a-z_]+)*\]$/i.exec(text.trim());
  if (!m) return null;
  return MEDIA[m[1].toLowerCase()] ?? "Sent something WhatsApp doesn't pass on";
}

/** The newest message in one line, for the list. Pure. */
export function previewOf(m: KeptMessage): string {
  const media = mediaOf(m.text);
  const words = media ?? m.text.replace(/\s+/g, " ").trim();
  const homes = m.cards?.length ? (m.cards.length === 1 ? `1 home (${m.cards[0]})` : `${m.cards.length} homes`) : "";
  const line = [words, homes].filter(Boolean).join(" · ");
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}

// The website's WhatsApp buttons start the chat with these words (components/WhatsAppButton.tsx, the footer, Contact,
// Buying from abroad).
const WEBSITE_START = /^hi,? i(?:'|’)?m interested in the lexington\.?$|^hi,? i live abroad and i(?:'|’)?m interested in the lexington\.?$/i;

/** Where a chat started: our first message after a lead form, an advert, a website button, or they just wrote. Pure. */
export function cameFrom(t: Pick<ThreadSummary, "first" | "fromAd">): Came {
  if (t.first?.template) return "form";
  if (t.fromAd) return "ad";
  if (t.first?.from === "them" && WEBSITE_START.test(t.first.text.trim())) return "website";
  return "direct";
}

/**
 * Handed over to Niko and nobody has answered since (the assistant's own holding message goes with the handover, so
 * only a later message of the assistant's counts as answered). Pure.
 */
export function needsYouOf(t: Pick<ThreadSummary, "handedOver" | "lastAgentAt" | "lastOwnerAt" | "seller" | "optedOut">): string | null {
  const at = Date.parse(t.handedOver?.at ?? "");
  if (!Number.isFinite(at) || t.seller || t.optedOut) return null;
  const after = (iso: string | null | undefined) => Number.isFinite(Date.parse(iso ?? "")) && Date.parse(iso as string) > at + 60_000;
  if (after(t.lastAgentAt) || after(t.lastOwnerAt)) return null;
  const reason = (t.handedOver?.reason ?? "").replace(/\s+/g, " ").trim();
  if (!reason) return "Handed over to you";
  return `Handed over to you: ${reason.length > 110 ? `${reason.slice(0, 109)}…` : reason}`;
}

/**
 * In a chat the team took over, they wrote after the team's last message (and after Kweku's, the day-before visit
 * reminder): their words wait for the team, who answer them or hand the chat back to Kweku. Pure.
 */
export function wroteBackOf(t: Pick<ThreadSummary, "takenOver" | "lastTheirsAt" | "lastOwnerAt" | "lastAgentAt" | "seller" | "optedOut">): boolean {
  if (!t.takenOver || t.seller || t.optedOut) return false;
  const theirs = Date.parse(t.lastTheirsAt ?? "");
  if (!Number.isFinite(theirs)) return false;
  const before = (iso: string | null | undefined) => !Number.isFinite(Date.parse(iso ?? "")) || Date.parse(iso as string) < theirs;
  return before(t.lastOwnerAt) && before(t.lastAgentAt);
}

/** Out of the assistant's hands for good. Pure. */
export function closedOf(t: Pick<ThreadSummary, "seller" | "optedOut">): string | null {
  if (t.seller) return "Selling something: asked to email sales";
  if (t.optedOut) return "Asked for no more messages";
  return null;
}

/** The next visit or video tour booked through this chat or by this person ("Visit Tue 16 Dec at 10:00"). Pure. */
export function visitOf(t: Pick<ThreadSummary, "_id" | "leadId">, visits: readonly ComingVisit[]): string | null {
  const mine = visits
    .filter((v) => v.slot && ((v.threadId && v.threadId === t._id) || (v.leadId && t.leadId && v.leadId === t.leadId)))
    .sort((a, b) => a.slot.localeCompare(b.slot));
  const next = mine[0];
  if (!next || !/^\d{4}-\d{2}-\d{2}T\d{2}/.test(next.slot)) return null;
  return `${next.kind === "video" ? "Video tour" : "Visit"} ${slotLabel(next.slot as SlotKey, true)}`;
}

/** One chat for the list. Pure. */
export function rowOf(t: ThreadSummary, visits: readonly ComingVisit[]): ChatRow {
  const digits = t.senderId.replace(/\D/g, "");
  return {
    id: t._id,
    name: chatName(t),
    number: displayNumber(t.senderId),
    digits,
    leadId: t.leadId ?? null,
    came: cameFrom(t),
    last: t.last ? { from: t.last.from, text: previewOf(t.last), at: t.last.at } : null,
    lastTheirsAt: t.lastTheirsAt ?? null,
    replied: (t.theirs ?? 0) > 0,
    needsYou: needsYouOf(t),
    takenOver: t.takenOver && !t.seller && !t.optedOut ? { by: t.takenOver.by?.trim() || null } : null,
    wroteBack: wroteBackOf(t),
    closed: closedOf(t),
    visit: visitOf(t, visits),
  };
}

const atOf = (row: ChatRow) => Date.parse(row.last?.at ?? "") || 0;

/** The list: the chats with the newest message first. Pure. */
export function chatRows(threads: readonly ThreadSummary[], visits: readonly ComingVisit[]): ChatRow[] {
  return threads.map((t) => rowOf(t, visits)).sort((a, b) => atOf(b) - atOf(a) || a.name.localeCompare(b.name));
}

/** A whole chat as the conversation shows it. Pure. */
export function shownMessages(messages: readonly KeptMessage[]): ShownMessage[] {
  return messages
    .filter((m) => m && typeof m.text === "string" && typeof m.at === "string")
    .map((m, i) => {
      const media = m.from === "them" ? mediaOf(m.text) : null;
      return {
        key: m._key || `m${i}`,
        from: m.from,
        text: media ? "" : m.text,
        media,
        at: m.at,
        cards: (m.cards ?? []).filter((c) => typeof c === "string" && /^[A-Za-z0-9-]{1,12}$/.test(c)),
        link: typeof m.link === "string" && /^https?:\/\//.test(m.link) ? m.link : null,
        template: m.template === true,
        image: typeof m.image === "string" && /^https:\/\/www\.lexington\.com\.gh\/[\w./-]+$/.test(m.image) ? m.image : null,
        by: m.by?.trim() || null,
      };
    });
}

/** The thread as read for its page: the list's fields, the whole chat and the assistant's own state. */
export type ThreadDoc = ThreadSummary &
  Pick<ChatThread, "ownerActiveUntil" | "lockedUntil" | "followedUpAt"> & {
    messages?: KeptMessage[] | null;
    adHeadline?: string | null;
  };

/** Why the assistant stays out of a chat, and until when (none: for good, until it's switched back on, or handed back). */
export interface Quiet {
  why: string;
  until: string | null;
  /** Someone wrote in the chat by hand: who (a login of the app; none: the office). The screen says "you" to the office. */
  wrote?: { by: string | null };
  /** The team took the chat over: Kweku stays out until someone hands it back (16 Dec 2026). */
  taken?: boolean;
  /** "Hand back to Kweku" shows: it is out of this chat only until someone lets it back in. */
  handBack?: boolean;
}

/** Why the assistant stays out of the chat now: its own rule (lib/agents/chatCore.ts quietReason), said plainly. Pure. */
export function quietOf(t: ThreadDoc, kweku: KwekuState, nowMs: number): Quiet | null {
  if (kweku === "paused") return { why: "Kweku is paused for every chat on the Connect page", until: null };
  if (kweku === "off") return { why: "Kweku is switched off", until: null };
  const thread = {
    _id: t._id,
    _type: "chatThread",
    channel: "whatsapp",
    senderId: t.senderId,
    messages: (t.messages ?? []).map((m) => ({ _key: m._key ?? "", from: m.from, text: m.text, at: m.at })),
    handedOver: t.handedOver?.at ? { at: t.handedOver.at, reason: t.handedOver.reason ?? "" } : null,
    ownerActiveUntil: t.ownerActiveUntil ?? null,
    takenOver: t.takenOver?.at ? { at: t.takenOver.at, by: t.takenOver.by ?? null } : null,
    optedOut: t.optedOut ?? null,
    seller: t.seller ?? null,
  } satisfies ChatThread;
  if (!quietReason(thread, nowMs)) return null;
  if (t.seller) return { why: "they sell something, and were asked to email the sales address", until: null };
  if (t.optedOut) return { why: "they asked for no more messages", until: null };
  // However long ago: until someone hands it back (16 Dec 2026).
  if (thread.takenOver) return { why: "the team took over this chat", until: null, wrote: { by: thread.takenOver.by?.trim() || null }, taken: true, handBack: true };
  const owner = Date.parse(t.ownerActiveUntil ?? "");
  if (Number.isFinite(owner) && owner > nowMs) {
    const by = [...(t.messages ?? [])].reverse().find((m) => m.from === "owner")?.by?.trim() || null;
    return { why: "you wrote in this chat", until: new Date(owner).toISOString(), wrote: { by }, handBack: true };
  }
  const handed = Date.parse(t.handedOver?.at ?? "");
  if (Number.isFinite(handed)) return { why: "it handed this chat over to you", until: new Date(handed + OWNER_QUIET_HOURS * 3_600_000).toISOString(), handBack: true };
  return null;
}

/** One chat's page. Pure. */
export function chatPage(t: ThreadDoc, visits: readonly ComingVisit[], kweku: KwekuState, nowMs: number): ChatPageData {
  const messages = shownMessages(t.messages ?? []);
  const lastTheirsAt = [...messages].reverse().find((m) => m.from === "them")?.at ?? null;
  const summary: ThreadSummary = {
    ...t,
    first: t.messages?.[0] ?? null,
    last: t.messages?.[t.messages.length - 1] ?? null,
    lastTheirsAt,
    lastAgentAt: [...messages].reverse().find((m) => m.from === "agent")?.at ?? null,
    lastOwnerAt: [...messages].reverse().find((m) => m.from === "owner")?.at ?? null,
    theirs: messages.filter((m) => m.from === "them").length,
  };
  const open = replyWindowOpen(lastTheirsAt, nowMs);
  return {
    row: rowOf(summary, visits),
    messages,
    open,
    until: open && lastTheirsAt ? new Date(Date.parse(lastTheirsAt) + 24 * 3_600_000).toISOString() : null,
    quiet: quietOf(t, kweku, nowMs),
    writing: Number.isFinite(Date.parse(t.lockedUntil ?? "")) && Date.parse(t.lockedUntil as string) > nowMs,
    kweku,
    adHeadline: t.adHeadline?.trim() || null,
    now: new Date(nowMs).toISOString(),
  };
}
