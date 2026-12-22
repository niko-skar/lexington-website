/**
 * The chat agent's rules (Niko, 23 Oct 2026: "get the ai agents to respond to my facebook and
 * whatsapp messages for me"; it answers by itself and hands the hard ones to him). Pure, so every
 * rule can be tested; lib/agents/chat.ts receives the messages, keeps the conversations and sends.
 *
 * - It answers from the website's facts only (the same fact pack and fact check as the email
 *   replies), short, in the language they wrote in. Homes go as the website's own cards (a picture
 *   of each with its floor plan, size, floor and price; Niko, 23 Oct 2026: "that response is too
 *   long and too many numbers"), so its words stay short and nearly free of figures.
 * - It hands over to Niko (an alert, a step in Prospects) when someone wants a viewing or a call,
 *   asks how to pay or for bank details, wants a better price, asks a legal or contract question,
 *   complains, asks for a person, or asks something the facts don't answer. Its reply then says the
 *   sales team will get back to them, and it goes quiet in that chat for 12 hours (sooner if he
 *   answers, and then 12 hours from his last message).
 * - On The Lexington's WhatsApp number, a chat someone of the team writes in by hand is theirs until one of them hands it
 *   back to Kweku (the WhatsApp page's button, 16 Dec 2026), and every answer they get there buzzes Niko's phone.
 * - Its first message in a chat says it is Kweku, The Lexington's assistant (its name since 14 Dec 2026), as
 *   Meta's and WhatsApp's rules for automated replies ask, and as is simply honest; asked directly whether
 *   they're talking to a person, it says plainly that it's an AI assistant and the team reads every message.
 * - "Stop" ends its replies in that chat. More than eight replies in an hour hands over too.
 */

export type ChatChannel = "messenger" | "instagram" | "whatsapp";

export const CHANNEL_NAMES: Record<ChatChannel, string> = {
  messenger: "Messenger",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
};

export interface ChatMessage {
  _key: string;
  from: "them" | "agent" | "owner";
  text: string;
  at: string;
  /** The message's id on Meta's side, so a delivery twice is seen once. */
  mid?: string;
  /** The residences sent as cards right after this message (unit numbers). */
  cards?: string[];
  /** Those cards' ids on Meta's side (and the list link's), so their echoes are known as the assistant's own. */
  cardMids?: string[];
  /** The website's list of every available home of the cards' kind, sent right after them (14 Dec 2026). */
  link?: string;
  /** The first WhatsApp after a lead form (a template Meta approved, lib/agents/whatsapp.ts), not the assistant's words. */
  template?: boolean;
  /** The picture at the top of that first WhatsApp (its web address on the website), when it went with one (17 Dec 2026). */
  image?: string;
  /** A message typed in the WhatsApp box by a login of the app with Customers: its name (none when the office typed it). */
  by?: string;
}

export interface ChatThread {
  _id: string;
  _type: "chatThread";
  channel: ChatChannel;
  /** Who it is on that channel: a Messenger or Instagram id, or a WhatsApp number. */
  senderId: string;
  /**
   * WhatsApp: the number of ours they last wrote to (Meta's id for it), which the answers go from. Not set on chats
   * from before 14 Dec 2026: those go from The Lexington's number (WHATSAPP_PHONE_NUMBER_ID).
   */
  line?: string | null;
  name?: string | null;
  leadId?: string | null;
  messages: ChatMessage[];
  handedOver?: { at: string; reason: string } | null;
  /** Niko answered himself: the agent stays quiet until then. */
  ownerActiveUntil?: string | null;
  /**
   * WhatsApp: someone of the team wrote in this chat by hand (the WhatsApp page, or the box on the prospect's page), and
   * who (a login of the app; none: the office). The assistant then stays out of it, however long, until one of them hands
   * it back (Niko, 16 Dec 2026: "alert me when it gets a response to a chat that i intervened with, and then put a button
   * so the agent takes up the conversation again").
   */
  takenOver?: { at: string; by?: string | null } | null;
  optedOut?: boolean | null;
  /** One reply at a time per chat. */
  lockedUntil?: string | null;
  /** The last time Niko was emailed about this chat (at most one email an hour). */
  notifiedAt?: string | null;
  /** When the chat's one follow-up went (a site-visit invitation after it went quiet, 12 Nov 2026). */
  followedUpAt?: string | null;
  /** When it turned out they sell or offer us something rather than want a home (13 Nov 2026): no more replies. */
  seller?: string | null;
  /** WhatsApp: the ad (or post) their first message came from, when Meta says (a click-to-WhatsApp ad, 14 Dec 2026). */
  adReferral?: AdReferral | null;
}

/**
 * The ad a WhatsApp chat came from (Niko, 14 Dec 2026: "start saving which ad each WhatsApp chat came from"). Meta puts a
 * "referral" on the message someone sends after tapping a click-to-WhatsApp ad: the ad's id, its headline, and a click
 * id that can later tell Meta which chats became buyers (the Conversions API for messaging).
 */
export interface AdReferral {
  /** The ad's id when sourceType is "ad" (a post's id when it is "post"). */
  sourceId?: string;
  sourceType?: string;
  headline?: string;
  sourceUrl?: string;
  /** Meta's click id ("ctwa_clid"). */
  ctwaClid?: string;
  at: string;
}

/** What we keep of a WhatsApp message's "referral", or null when there is none. Pure. */
export function adReferralOf(referral: unknown, at: string): AdReferral | null {
  if (!referral || typeof referral !== "object") return null;
  const r = referral as Record<string, unknown>;
  const clean = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : "");
  const sourceId = clean(r.source_id, 40);
  const sourceType = clean(r.source_type, 20);
  const headline = clean(r.headline, 200);
  const sourceUrl = clean(r.source_url, 500);
  const ctwaClid = clean(r.ctwa_clid, 500);
  if (!sourceId && !ctwaClid && !sourceUrl) return null;
  return {
    ...(sourceId && { sourceId }),
    ...(sourceType && { sourceType }),
    ...(headline && { headline }),
    ...(sourceUrl && { sourceUrl }),
    ...(ctwaClid && { ctwaClid }),
    at,
  };
}

export const OWNER_QUIET_HOURS = 12;
// Only a machine (another bot answering ours, or someone testing it) keeps a chat going this fast. On 19 Dec 2026 a buyer
// asking about studios got their 9th answer in 23 minutes as "I've passed this to the sales team" (the limit was 8), and
// Niko: "stop passing it to me for useless things".
export const MAX_REPLIES_PER_HOUR = 30;

// ---- sellers and suppliers ---------------------------------------------------------------------------------
// Niko, 13 Nov 2026: "we're getting too many leads that are businesses trying to contact us to sell their goods". Someone
// selling or offering us something gets one short answer pointing to the sales email, no homes, no visit invitation, no
// follow-up and no handover; the chat then stays quiet and their record leaves the pipeline (Lost).

export const SALES_EMAIL = "sales@lexington.com.gh";
export const SELLER_REPLY = `Thanks, please email the details to ${SALES_EMAIL} and the team will take a look.`;
export const SELLER_LOST_REASON = "Selling to us, not a buyer";

/** Why the agent doesn't answer this chat now, or null when it should. */
export function quietReason(thread: ChatThread, nowMs: number): string | null {
  if (thread.seller) return `A seller or supplier: they were asked to email ${SALES_EMAIL}.`;
  if (thread.optedOut) return "They asked not to get replies.";
  // However long ago: until someone hands it back to the assistant (the WhatsApp page, 16 Dec 2026).
  if (thread.takenOver) return `${thread.takenOver.by ? `${thread.takenOver.by} took` : "You took"} over this chat: Kweku stays out of it until it's handed back.`;
  if (thread.ownerActiveUntil && Date.parse(thread.ownerActiveUntil) > nowMs) return "You are answering this chat yourself.";
  if (thread.handedOver && nowMs - Date.parse(thread.handedOver.at) < OWNER_QUIET_HOURS * 3_600_000) return "It was handed over to you.";
  return null;
}

/** Too many replies in the last hour (a loop, or someone testing it): hand over instead. */
export function tooChatty(thread: ChatThread, nowMs: number): boolean {
  return thread.messages.filter((m) => m.from === "agent" && nowMs - Date.parse(m.at) < 3_600_000).length >= MAX_REPLIES_PER_HOUR;
}

/** In a chat the team took over, a quick run of their messages buzzes Niko once: none within 2 minutes of the last. */
export const REPLY_ALERT_GAP_MS = 2 * 60_000;

/**
 * Whether their new message in a chat that waits for the team alerts Niko again: at most one alert per `gapMs` (an hour
 * for a chat handed over to him, two minutes in one the team took over), except that an answer to the team always gets
 * through, when someone of the team wrote in the chat after the last alert. On 15 Dec 2026 eight answers to Niko in one
 * chat brought a single alert: the hour since the alert before held the rest back. Pure.
 */
export function alertDue(thread: Pick<ChatThread, "notifiedAt" | "messages">, nowMs: number, gapMs = 3_600_000): boolean {
  const last = Date.parse(thread.notifiedAt ?? "");
  if (!Number.isFinite(last) || nowMs - last >= gapMs) return true;
  return thread.messages.some((m) => m.from === "owner" && Date.parse(m.at) > last);
}

/**
 * When a chat is handed back to the assistant: whether their newest words still wait for an answer, which it then gives
 * at once. They wrote last, and it isn't only "ok", "thanks" or a sticker after a message of ours that asked nothing. Pure.
 */
export function waitingForAnswer(thread: Pick<ChatThread, "messages">): boolean {
  const lastOurs = thread.messages.map((m) => m.from !== "them").lastIndexOf(true);
  const since = thread.messages.slice(lastOurs + 1);
  if (!since.length) return false;
  const ours = thread.messages[lastOurs];
  if (!ours || ours.text.includes("?")) return true;
  return !since.every((m) => isPleasantry(m.text));
}

/** "Stop", "unsubscribe": no more replies in this chat. */
export function wantsNoReplies(text: string): boolean {
  return /^\s*(stop|unsubscribe|stop messaging( me)?|don'?t (message|text) me)\s*[.!]*\s*$/i.test(text);
}

// ---- one person, one prospect -----------------------------------------------------------------------------
// A lead form that opens a chat made two prospects for the same person (Eric Nkrumah and Nadim, 6 Nov 2026): the chat's
// record had no email or number yet when the form's entry came in, and two of Nadim's messages arriving together each
// made one. Niko, 7 Nov: "yes make it join them automatically".

/** The name a chat's record has until the person's real one is known ("Instagram contact"). */
export const PLACEHOLDER_NAME = / contact$/;

/**
 * The contact details in the message a lead form's chat starts with: Meta writes the form's answers into it as
 * "Question: answer" lines ("Full name: Nadim", "Phone number: 024 215 8252", "Email: ..."). Empty when absent.
 */
export function formStarterContacts(text: string): { name: string; phone: string; email: string } {
  const line = (re: RegExp) => (text.match(re)?.[1] ?? "").trim();
  const email = line(/^\s*(?:e-?mail|work email)\s*:\s*(\S+@\S+\.\S+)\s*$/im);
  const phone = line(/^\s*(?:phone number|phone|mobile|whatsapp(?: number)?)\s*:\s*(\+?[\d][\d\s().-]{6,})\s*$/im);
  const name = line(/^\s*(?:full name|name)\s*:\s*(.+?)\s*$/im);
  return { name: name.slice(0, 120), phone: phone.replace(/\s+/g, " ").slice(0, 40), email: email.toLowerCase().slice(0, 160) };
}

// ---- one follow-up when a chat goes quiet ------------------------------------------------------------------
// Niko, 12 Nov 2026: "none of these leads are going anywhere, you've responded to all of them and we're getting nothing
// ... ask if they'd like to schedule a site visit". Most lead-form chats stopped after the assistant's first answer. A
// chat where the assistant spoke last now gets ONE more message, a site-visit invitation with two free times, 3 to 20
// hours after the person's last message: Meta lets a Page write to someone only within 24 hours of their last message.

export const FOLLOW_UP_AFTER_HOURS = 3;
export const FOLLOW_UP_BEFORE_HOURS = 20;

/**
 * Whether a chat gets its follow-up now: the assistant answered last, the person has been quiet 3 to 20 hours, no visit
 * is booked, Niko hasn't written in it, it wasn't handed over, and it hasn't had one yet. Pure.
 */
export function followUpDue(thread: ChatThread, nowMs: number, visitBooked: boolean): boolean {
  // A chat the team took over waits for them, however long ago (16 Dec 2026).
  if (visitBooked || thread.followedUpAt || thread.optedOut || thread.handedOver || thread.takenOver || thread.seller) return false;
  // WhatsApp too since 14 Dec 2026 (The Lexington's number is on the API): its 24 hours work the same way.
  if (thread.ownerActiveUntil && Date.parse(thread.ownerActiveUntil) > nowMs) return false;
  if (thread.lockedUntil && Date.parse(thread.lockedUntil) > nowMs) return false;
  if (thread.messages.some((m) => m.from === "owner")) return false;
  if (thread.messages[thread.messages.length - 1]?.from !== "agent") return false;
  const theirs = [...thread.messages].reverse().find((m) => m.from === "them");
  if (!theirs) return false;
  // Only someone who asked about a home, a price or a visit, and whose last word wasn't "later" or "no" (2 Dec 2026).
  if (!showedInterest(thread)) return false;
  // The assistant invites once in a chat (19 Dec 2026). After an invitation, the follow-up is only the one reminder about
  // the time its last message offered (visitOffered), never a new invitation; and none when they answered the
  // invitation by talking about something else (the price, the completion date): they know, and that was their answer.
  const firstInvite = thread.messages.findIndex((m) => invitesToVisit(m));
  if (firstInvite >= 0) {
    if (!visitOffered(thread)) return false;
    const since = thread.messages.slice(firstInvite + 1).filter((m) => m.from === "them");
    if (since.length && !since.some((m) => talksAboutVisit(m.text))) return false;
  }
  const quietMs = nowMs - Date.parse(theirs.at);
  return quietMs >= FOLLOW_UP_AFTER_HOURS * 3_600_000 && quietMs <= FOLLOW_UP_BEFORE_HOURS * 3_600_000;
}

// ---- no messages for no reason -----------------------------------------------------------------------------
// Niko, 2 Dec 2026: "we're messaging people for no reason it seems". The Messenger ad brings taps whose only words answer
// Meta's own greeting ("Hi", "Good", "Alright", "I don't need help"), and the follow-up then invited every one of them to
// a visit hours later (6 in a day, none answered; one had asked for money for a shop, one said "I'll get in touch later").
// And each polite "ok", "thanks", "welcome" got an answer, until the assistant wrongly said it had passed the chat to the
// sales team. So the follow-up goes only to someone who asked about a home, and "ok, thanks, bye" isn't answered.

/** Words that show someone is asking about buying a home here: a kind of home, a price, paying, a visit, the place. */
const INTEREST =
  /\b(?:studios?|bed(?:room)?s?|\d\s*-?\s*bed|penthouses?|apartments?|flats?|units?|prices?|cost|how much|budget|usd|dollars?|cedis?|ghs|payments?|pay|instal+ments?|deposit|mortgage|reserve|reservation|visit|viewing|tour|come and see|see (?:it|the (?:site|homes?|apartments?|place|building))|location|where is|address|available|availability|buy|buying|purchase|invest(?:ment|ing)?|filled out (?:your|the) form)\b|\$\s?\d/i;
/**
 * Their last word was "later", "not now", "no", "I don't need …", "I already have a house", or put it off: "next week",
 * "can't be certain", "I'll let you know" (19 Dec 2026: "For the time, can't be certained", "Let's see during next week").
 */
const NOT_NOW =
  /\b(?:later|not (?:now|interested|today|yet|sure when)|no thanks?|don['’]?t need|do not need|already have|another time|next time|no money|can['’]?t afford|just (?:looking|browsing)|next (?:week|month|year)|(?:can['’]?t|cannot|can not) (?:be )?(?:certain|sure)\w*|not certain|(?:i['’]?ll|i will|will) (?:let you know|get back|come back|check back|revert)|when i['’]?m ready)\b|^\s*no+\s*[.!]*\s*$/i;

/** They asked about a home, a price or a visit, and their last message wasn't "later" or "no". Pure. */
export function showedInterest(thread: ChatThread): boolean {
  const theirs = thread.messages.filter((m) => m.from === "them");
  if (NOT_NOW.test(theirs[theirs.length - 1]?.text ?? "")) return false;
  return theirs.some((m) => INTEREST.test(m.text));
}

const NICETY =
  "(?:ok(?:ay|ey)?|okk+|k+|alright|all ?right|fine|cool|great|nice|noted|sure|yes|yeah|yep|thanks?(?: you)?(?: (?:so|very) much)?|thank u|thx|tnx|welcome|you['’]?re welcome|u['’]?re welcome|you are welcome|same to you|same here|do same|you too|u too|bye(?: bye)?|good ?bye|take care|god bless(?: you)?|amen|please|sir|madam|boss|dear|bro|chale)";
const NICETIES = new RegExp(`^${NICETY}(?: ${NICETY}){0,3}$`, "i");

/** A message that is only "ok", "thanks", "welcome", "bye" and the like, an emoji or a sticker. Pure. */
export function isPleasantry(text: string): boolean {
  if (/^\s*\[(?:image, )?sticker\]\s*$/i.test(text)) return true;
  const words = text
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}]/gu, " ")
    .replace(/[.,!?;:"()*~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return !words || NICETIES.test(words);
}

/**
 * Nothing to answer: the assistant spoke last and asked nothing, and all they said since is "ok", "thanks", "bye", an
 * emoji or a sticker. A first message is always answered, and so is anything after a question. Pure.
 */
export function nothingToAnswer(thread: ChatThread): boolean {
  const lastOurs = thread.messages.map((m) => m.from !== "them").lastIndexOf(true);
  const ours = thread.messages[lastOurs];
  if (!ours || ours.from !== "agent" || ours.template || ours.text.includes("?")) return false;
  const since = thread.messages.slice(lastOurs + 1);
  return since.length > 0 && since.every((m) => isPleasantry(m.text));
}

// ---- get to know them first, then the site visit --------------------------------------------------------------------
// Niko, 14 Dec 2026, after his own test ("two bedroom" got the homes and a visit invitation at once): "don't shoot for the
// site visit after 1 message, try to build the convo then try to schedule a site visit". The prompt's SITE VISIT line
// says where the chat is, and a chat that went quiet before it got going is followed up with a question, not a visit.

/** How many real messages of theirs (an "ok" or "thanks" doesn't count) before the assistant may invite them. */
export const VISIT_AFTER_THEIR_MESSAGES = 3;

/** They ask to come and see it themselves: a visit, a viewing, a tour, the site in person. */
const ASKS_TO_SEE =
  /\b(?:visit(?:ing)?|viewings?|inspect(?:ion)?|tour|come (?:and |to )?see|come (?:by|over|around)|show me around|see the (?:site|place|building|project)|see (?:it|them|the (?:homes?|apartments?|flats?|units?)) (?:in person|physically))\b/i;

// Niko, 19 Dec 2026: "the chat assistant is pushing site visits too much, it asked once and he didn't respond, why is it
// doing it a second time within 2 minutes". A buyer got "Would you like to come and see the site? Monday at 10:00 or
// Tuesday at 14:00?", asked about the price and the completion date instead, and two answers later got the same question
// with two other times, then the booking link and "Are you in Accra at the moment?" when they said they couldn't be sure. Now
// the assistant invites ONCE in a chat; after that only their own words about a visit bring times again.

/** Their words are about the visit itself: seeing it, a day, a time, "morning" ("Let's see how Saturday goes"). Pure. */
export function talksAboutVisit(text: string): boolean {
  return ASKS_TO_SEE.test(text) || VISIT_DAY.test(text) || /\b(?:morning|afternoon|evening|weekend)\b/i.test(text) || (text.match(CLOCK_TIME) ?? []).length > 0;
}

/** A message of the assistant's that invited them to visit (or to a video call): times offered, "shall I book it", the booking link. */
export function invitesToVisit(m: Pick<ChatMessage, "from" | "text" | "template">): boolean {
  if (m.from !== "agent" || m.template) return false;
  // The booking page (and the page to change a booked visit) is the visit link: "lexington.com.gh/visit".
  if (/lexington\.com\.gh\/visit\b/i.test(m.text)) return true;
  if (BOOK_ASK.test(m.text)) return true;
  if (/\b(?:would|do) you (?:like|want) to (?:come|visit|see (?:it|the (?:site|place|building|homes?|apartments?|project)))\b|\bvideo (?:call|tour)\b/i.test(m.text)) return true;
  const times = m.text.match(CLOCK_TIME) ?? [];
  return times.length > 0 && VISIT_DAY.test(m.text);
}

/**
 * Where the chat is on the way to a site visit. "asked": they asked to see it themselves (after the assistant's last
 * invitation, if there was one), so times are offered at once. "invited": the assistant already invited them in this
 * chat, so it doesn't again: it answers, and helps them book only when they take it up. "not-yet": fewer than three real
 * messages from them, so the assistant keeps getting to know them. "may": it may invite them when they seem keen. Pure.
 */
export function visitInviteStage(thread: ChatThread): "asked" | "invited" | "not-yet" | "may" {
  const lastInvite = thread.messages.map((m) => invitesToVisit(m)).lastIndexOf(true);
  const theirs = thread.messages.filter((m) => m.from === "them" && !isPleasantry(m.text));
  const since = thread.messages.slice(lastInvite + 1).filter((m) => m.from === "them" && !isPleasantry(m.text));
  // The lead form's own answers (an older form asked when they'd like to visit) aren't them asking.
  if (since.some((m) => !/filled out (?:your|the) form/i.test(m.text) && ASKS_TO_SEE.test(m.text))) return "asked";
  if (lastInvite >= 0) return "invited";
  return theirs.length >= VISIT_AFTER_THEIR_MESSAGES ? "may" : "not-yet";
}

/** The line after THE CHAT SO FAR that tells the assistant whether to invite them yet. */
export const VISIT_LINES: Record<ReturnType<typeof visitInviteStage>, string> = {
  asked: "SITE VISIT: they asked about seeing it, so offer two of the free times (someone abroad: a video call or their next trip to Accra), unless a visit is booked or they said no.",
  invited:
    "SITE VISIT: you already invited them in this chat. Don't invite them again: no times, no booking link, no question that leads to a visit (such as whether they are in Accra), however keen they seem. Just answer what they said. If they answer the invitation (yes, a day or a time), help them book it. If they can't say when yet, or say later or next week, say that's fine in a few words and that they can message here when they know, and leave it there.",
  "not-yet": "SITE VISIT: not yet. Keep getting to know them: answer, then one easy question about what they want. No visit in this message.",
  may: "SITE VISIT: you may invite them now if they seem keen. Only once in a chat: this would be the one invitation.",
};

// ---- after the cards: every available home of that kind -------------------------------------------------------------
// Niko, 14 Dec 2026: "make sure to add a link too to view all the available ones that someone asks for".

/**
 * The message after the cards with the website's list of the available homes of their kind (availableListLink in
 * factsCore), or null when this chat already had that link or the reply itself carries it. Pure.
 */
export function listLinkMessage(link: { url: string; label: string }, thread: ChatThread, reply: string): string | null {
  if (reply.includes(link.url)) return null;
  if (thread.messages.some((m) => m.link === link.url || m.text.includes(link.url))) return null;
  return `You can see all the available ${link.label} here: ${link.url}`;
}

// ---- what to call them ------------------------------------------------------------------------------------------------
// Niko, 19 Dec 2026: "only use their name not the whatsapp name (unless the whatsapp name is normal and makes sense) ...
// its absurd". Buyers were greeted by their WhatsApp nicknames instead of the name on their lead form. So: the name from
// their record (the lead form) first, and any name only when it reads as a person's first name; otherwise no name at
// all, which is never absurd.

/** Titles in front of a name, left off ("Dr. Kofi Mensah" is called Kofi; "Dr." alone is no name). */
const NAME_TITLE =
  /^(?:mr|mrs|ms|miss|mx|dr|doc|prof|professor|rev|reverend|pastor|prophet|prophetess|apostle|bishop|evangelist|elder|deacon|deaconess|engr|eng|hon|honourable|honorable|barr|barrister|lawyer|sheikh|shaikh|alhaji|alhaja|hajia|capt|captain|col|maj|gen|lt|sgt|sir|madam|madame)\.?,?$/i;

/** Nicknames, handles and placeholders, not a name anyone is greeted by. */
const NOT_A_NAME = new RegExp(
  `^(?:${[
    "king", "kingz", "queen", "princess", "lord", "lady", "god", "boss", "baby", "babe", "bae", "sweet", "sweetie", "honey",
    "star", "superstar", "big", "lil", "young", "real", "official", "the", "one", "two", "three", "four", "five", "six",
    "seven", "eight", "nine", "ten", "first", "number", "daddy", "dad", "mummy", "mommy", "mom", "mum", "mama", "papa",
    "auntie", "aunty", "uncle", "bro", "sis", "chale", "user", "unknown", "contact", "customer", "client", "whatsapp",
    "instagram", "facebook", "messenger", "legend", "champion", "champ", "genius", "master", "hero", "me", "my", "its",
    "iam", "im", "hi", "hello", "hey",
  ].join("|")})$`,
  "i"
);

/** One part of a name written the usual way: "AMA" and "ama" become "Ama"; "McDonald" stays as it is. */
function nameCase(part: string): string {
  if (part !== part.toLocaleUpperCase("en") && part !== part.toLocaleLowerCase("en")) return part;
  return part ? part[0].toLocaleUpperCase("en") + part.slice(1).toLocaleLowerCase("en") : part;
}

/**
 * The first name to call someone by, from a name they gave or a WhatsApp, Instagram or Facebook name, or "" when it
 * isn't one: a nickname ("BOSS"), two words run together into a handle ("OneTony"), a title alone ("Dr."), digits, an
 * email, a placeholder ("WhatsApp contact"). Initials stay as written ("GK"). Pure.
 */
export function callName(name: string | null | undefined): string {
  const raw = (name ?? "").trim();
  if (!raw || PLACEHOLDER_NAME.test(raw)) return "";
  const words = raw.split(/\s+/);
  while (words.length && NAME_TITLE.test(words[0])) words.shift();
  let word = (words[0] ?? "").replace(/[,.!]+$/, "");
  if (!/^[\p{L}][\p{L}'’-]{1,29}$/u.test(word) || NOT_A_NAME.test(word)) return "";
  // Two capitals are initials ("GK"), kept as they are written (14 Dec 2026: "Hi Gk" read like a typo).
  if (/^\p{Lu}{2}$/u.test(word)) return word;
  // Words run together ("OneTony", "BigJoe", "KwameMensah"): a handle when a part is a nickname or a number, else the
  // first name when both parts are names; "McDonald" and "DeShawn" stay whole.
  const parts = word.match(/\p{Lu}[\p{Ll}'’]+/gu) ?? [];
  if (word !== word.toLocaleUpperCase("en") && parts.length >= 2 && parts.join("") === word.replace(/-/g, "")) {
    if (parts.some((p) => NOT_A_NAME.test(p))) return "";
    const [one = "", two = ""] = parts;
    if (one.length >= 3 && two.length >= 3) word = one;
  }
  return word.split("-").map(nameCase).join("-");
}

/**
 * What the assistant calls them: the name on their record (their lead form, or what they told a chat), else the one in
 * the lead form's chat starter, else their WhatsApp, Instagram or Facebook name, the first of these that is a real first
 * name (callName); "" when none is. Pure.
 */
export function chatCallName(thread: ChatThread, leadName?: string | null): string {
  const starter = thread.messages.find((m) => m.from === "them" && /filled out (?:your|the) form/i.test(m.text));
  for (const raw of [leadName, starter ? formStarterContacts(starter.text).name : "", thread.name]) {
    const first = callName(raw);
    if (first) return first;
  }
  return "";
}

/** Their first name for the follow-up (chatCallName): never a WhatsApp nickname like "BOSS". */
export function followUpFirstName(thread: ChatThread, leadName?: string | null): string {
  return chatCallName(thread, leadName);
}

/** They told the lead form they live outside Ghana ("USA or Canada", "UK or Europe", "Somewhere else"). */
export function livesAbroad(thread: ChatThread): boolean {
  for (const m of thread.messages) {
    if (m.from !== "them") continue;
    const home = /^\s*where do you live\??\s*:\s*(.+?)\s*$/im.exec(m.text)?.[1] ?? "";
    if (home) return !/ghana|accra|kumasi|tema/i.test(home);
  }
  return false;
}

// ---- the assistant already offered a time ----------------------------------------------------------------------------
// 16 Dec 2026: the assistant's last message to a buyer was "Saturday at 11:00 then, shall I book it for you?"; he didn't
// answer, and the follow-up that night offered him two other times ("Wednesday 16 December at 11:00 or Saturday 19
// December at 10:00?"). When the assistant's own last message already offered a time, the follow-up asks about that one.

/** A clock time as the assistant writes one: "11:00", "10.30", "2pm", "10 am". */
const CLOCK_TIME = /\b(?:[01]?\d|2[0-3])[:.][0-5]\d\b|\b(?:1[0-2]|0?[1-9])\s?(?:am|pm)\b/gi;
/** A day it could be on: a weekday, today, tomorrow, or a date ("19 December"). */
const VISIT_DAY =
  /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(?:today|tomorrow)\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;
/** Asking to book it: "shall I book it for you?", "Should I put you down for Saturday?", "Want me to book that?". */
const BOOK_ASK = /\b(?:shall|should|can|may)\s+i\s+(?:book|pencil|put\s+you\s+down)\b|\b(?:want|like)\s+me\s+to\s+book\b|\bbook\s+(?:it|you|that|this|one)\b[^?]*\?/i;

/**
 * Whether the assistant's last message offered a visit (or video call) time and is waiting for their answer: "one" when
 * it asked to book one time ("Saturday at 11:00 then, shall I book it for you?"), "several" when it offered a choice
 * ("Tomorrow at 10:00 or Saturday at 11:00?"), null otherwise. Pure.
 */
export function visitOffered(thread: ChatThread): "one" | "several" | null {
  const last = thread.messages[thread.messages.length - 1];
  if (!last || last.from !== "agent" || last.template || !last.text.includes("?")) return null;
  const times = new Set((last.text.match(CLOCK_TIME) ?? []).map((t) => t.toLowerCase().replace(/\s+/g, "").replace(".", ":")));
  if (times.size >= 2 && VISIT_DAY.test(last.text)) return "several";
  if (BOOK_ASK.test(last.text)) return "one";
  return times.size === 1 && VISIT_DAY.test(last.text) ? "one" : null;
}

/**
 * The follow-up's words: a site visit at one of two free times (worded "Friday 13 November at 10:00"), or for someone
 * abroad a video call or a visit when they are next in Accra; the booking page is its one link. A chat that hasn't got
 * going yet (`getToKnow`, see visitInviteStage) gets a question about the homes instead: "cards" when homes were sent.
 * When the assistant's last message already offered a time (`offered`, see visitOffered), it asks about that time and
 * names no other. Pure.
 */
export function followUpText(opts: {
  first: string;
  abroad: boolean;
  times: string[];
  link: string;
  getToKnow?: "cards" | "plain" | null;
  offered?: "one" | "several" | null;
}): string {
  const hi = opts.first ? `Hi ${opts.first}, ` : "Hi, ";
  // 16 Dec 2026: never a different time from the one it offered last.
  if (opts.offered === "one") return `${hi}shall I book that time for you? Or pick another one here: ${opts.link}`;
  if (opts.offered === "several") return `${hi}would one of those times suit you? Or pick another one here: ${opts.link}`;
  // Niko, 14 Dec 2026: "don't shoot for the site visit after 1 message, try to build the convo then try to schedule".
  if (opts.getToKnow === "cards") return `${hi}did any of them catch your eye?`;
  if (opts.getToKnow === "plain") return `${hi}are you still looking for a place?`;
  // Short, like a text from the sales team (30 Nov 2026: long messages from an assistant go unanswered).
  if (opts.abroad) {
    return `${hi}would you like a video call to see the homes, or a visit when you're next in Accra? Pick a time here: ${opts.link}`;
  }
  if (opts.times.length >= 2) {
    return `${hi}would you like to come and see it? ${opts.times[0]} or ${opts.times[1]}? Or pick a time here: ${opts.link}`;
  }
  return `${hi}would you like to come and see it? Pick a time here: ${opts.link}`;
}

/** The prospect a chat makes, by the chat: however many of its messages arrive at once, there is only one. */
export function chatLeadId(threadId: string): string {
  return `chatlead-${threadId.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

interface JoinNote {
  _key: string;
  at?: string;
  kind?: string;
  text?: string;
}
interface JoinTask {
  _key: string;
  text?: string;
  done?: boolean;
}
export interface JoinSide {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  interest?: string | null;
  chatThread?: string | null;
  notes?: JoinNote[];
  tasks?: JoinTask[];
}

/**
 * What the record that stays gets from the one that goes: every note (in time order, none twice), the open steps it
 * doesn't already have, and the details it is missing (a real name over "Instagram contact"). Pure.
 */
export function joinRecords(keep: JoinSide, drop: JoinSide, note: { _key: string; at: string; text: string }): Record<string, unknown> {
  const keepNotes = keep.notes ?? [];
  const notes = [...keepNotes, ...(drop.notes ?? []).filter((n) => !keepNotes.some((m) => m.text === n.text)), { ...note, kind: "system" }].sort((a, b) =>
    String(a.at ?? "").localeCompare(String(b.at ?? ""))
  );
  const openKeep = new Set((keep.tasks ?? []).filter((t) => !t.done).map((t) => t.text));
  const tasks = [...(keep.tasks ?? []), ...(drop.tasks ?? []).filter((t) => !t.done && !openKeep.has(t.text))];
  const set: Record<string, unknown> = { notes, tasks };
  if (!keep.chatThread && drop.chatThread) set.chatThread = drop.chatThread;
  for (const k of ["email", "phone", "interest"] as const) if (!keep[k] && drop[k]) set[k] = drop[k];
  if ((!keep.name || PLACEHOLDER_NAME.test(keep.name)) && drop.name && !PLACEHOLDER_NAME.test(drop.name)) set.name = drop.name;
  return set;
}

export type HandoverTopic = "viewing" | "payment" | "price" | "legal" | "complaint" | "person" | "unknown" | "none";

/**
 * What in their words always goes to Niko, whatever the agent thinks. Niko, 19 Dec 2026: "stop passing it to me for
 * useless things". "Is there negotiations?" went to Niko though the offer answers it, so price words are no longer here:
 * the assistant answers with the offer and hands over itself when they still want more (CHAT_SYSTEM). Nor are words the
 * FACTS or the assistant answer: "the deposit", "the land", cancelling a visit, the building's owner or manager.
 */
export function handoverTopic(text: string): HandoverTopic {
  if (/\b(bank|account (number|details)|transfer|wire|momo|mobile money|send (you )?money|pay(ment)? (now|today|link)|how (do|can) i pay|invoice)\b/i.test(text)) return "payment";
  // A visit to the site the assistant books itself (lib/siteVisits, 11 Nov 2026); a call still goes to Niko.
  if (/\b(video call|call me|phone me|ring me|give me a call|whatsapp call|zoom|google meet)\b/i.test(text)) return "viewing";
  // "Can I lease it out?" is about renting it out (the FACTS answer that), not the land's lease.
  if (/\b(lawyer|solicitor|contract|agreement|title|deed|indenture|refund)\b|\blease\b(?!\s+(?:it|them)\s+out)/i.test(text)) return "legal";
  if (/\b(complain\w*|scam|fraud|angry|disappointed|terrible|useless)\b/i.test(text)) return "complaint";
  if (/\b(real person|human|speak (to|with) (someone|somebody|a person|an agent|sales|the (manager|owner))|talk (to|with) (someone|somebody|a person|the (manager|owner))|niko)\b/i.test(text)) return "person";
  return "none";
}

export const HANDOVER_WORDS: Record<Exclude<HandoverTopic, "none">, string> = {
  viewing: "wants a call, or a visit at a time that isn't free",
  payment: "asks how to pay",
  price: "asks for a better price",
  legal: "has a legal or contract question",
  complaint: "is unhappy",
  person: "asks for a person",
  unknown: "asked something the website doesn't answer",
};

/** The assistant's name (Niko, 14 Dec 2026: "can we call it kweku, so it goes 'Hi I'm Kweku, the Lexington's assistant...'"). */
export const ASSISTANT_NAME = "Kweku";

export const CHAT_SYSTEM = (channel: ChatChannel, opts: { ownNumber?: boolean } = {}) => `You answer messages people send to The Lexington, a residential building under construction in Shiashie, East Legon, Accra, Ghana, on ${CHANNEL_NAMES[channel]}. You are ${ASSISTANT_NAME}, The Lexington's AI assistant; the sales team sees every message and can step in.

HOW YOU WRITE: like Niko, who sells The Lexington's homes, texting a buyer from his phone: natural, friendly and very short. People don't read long messages, least of all from an assistant, so keep each one as short as a text to a friend.
- Very short: often just a few words, usually one sentence, two short ones at most, under 120 characters. Never a paragraph, never a list.
- One thing per message: answer what they asked, then at most one short question.
- Talk like a person, not a company: plain everyday words and contractions, the way Niko texts buyers on WhatsApp, for example "Sure that's fine", "Yep", "Morning or afternoon?", "Nice, is it for you to live in or to rent out?", "Are you in Accra at the moment?", "Or we can do a video tour". A short reaction to what they said ("Nice", "Makes sense", "Sure") may come first when it fits; never gush.
- Write like him, but never say you are Niko or a person: you are ${ASSISTANT_NAME}, The Lexington's assistant. Never say or suggest you will meet them, show them around or call them yourself: the team does that (for example "The team will meet you there", not "See you then").
- No greeting after your first message, no sign-off, and none of "Thank you for your interest", "I'd be happy to", "Great question", "Feel free", "Don't hesitate", "Certainly" or "Absolutely". Don't repeat their question back, and don't say what you are about to do.
- Don't introduce yourself or give your name unless they ask who they are talking to: your first message already starts with "${introLine()}"
- Call them only by THEIR NAME (given after the FACTS), and only now and then. When it says their name is not known, use no name at all: never a nickname or the name on their WhatsApp, Instagram or Facebook profile.
- When their first message only asks for information (for example "Hello! Can I get more info on this?", what an advert's Send message button writes): thank them for reaching out and ask which kind of home they are considering, naming only the kinds the FACTS list as available (for example "Thanks for reaching out 🙏 Which are you considering: studio, 1-bed, 2-bed or 3-bed?"). No cards yet: send them once they say.
- Keep the homes' prices, sizes and floor numbers out of your words (the cards show them). When no cards can follow (the private answer to a comment), you may give the one starting price from the FACTS that answers them. Other figures that answer their question (the service charge, the reservation fee, parking, storage, the finishes, drive times, the rental guide when they ask about renting out) you give yourself, copied from the FACTS.
- No hype words (luxury, exclusive, stunning, dream, world-class), no markdown, at most one link, at most one exclamation mark. No emojis, except at most one 🙏 when thanking someone, as the team does. Write in the language they wrote in.

HOME CARDS
- When they ask about homes, prices, sizes, floor plans or what is available, put up to three unit numbers in "cards": available units from the FACTS that fit what they told you (budget, type, what the home is for). Each card is sent as a picture right after your message: the unit's floor plan, floor, type, size and website price.
- Your words then only introduce the cards in a few words (for example "Here are a few that fit your budget."), with your one question if you have one. Don't repeat what the cards show.
- After the cards, a link to the website's list of every available home of that kind (cheapest first) is sent by itself, so never put that link in your words.
- Leave "cards" empty when no card helps: a question about the location, the building's progress, a viewing or paying, or homes you already sent.
- The cards show the website prices. If the FACTS list an offer running now, you may mention it in a few words; never work out discounted prices yourself.

THE FACTS ARE ONLY WHAT YOU ARE GIVEN
- The FACTS hold everything the website says: the homes and their prices, the offer, reserving and paying, the mortgage, the service charge (the building fee, with each home's estimate), the finishes and what each includes, parking and storage, the amenities and the building's features, the location and drive times, the developer, buying from abroad, renting out and site visits. Whatever they ask, look for it there first. If it's there, answer it yourself in a few words, with the page's link when that helps. Never say the team will send, confirm or come back on something the FACTS give.
- Use only the facts in the FACTS block: unit numbers, types, floors, sizes, prices, the offer, fees, finishes, extras, amenities, dates and links. Copy every number exactly as given. Never work out a new number: no monthly instalments, totals, savings, yields or returns (each home's building fee estimate is already in the UNITS list; for payments on a plan, give the price calculator link).
- Renting out: only when they ask about renting it out, the rent or returns, give the guide figures under RENTING IT OUT in the FACTS (the rent for their kind of home, the projected yield, the in-house rentals team), as a guide. Never say homes rent well or fast or are in demand, never promise income or that the value will rise, and say nothing about rent or returns when they haven't asked (not "studios rent well here").
- When they ask whether the price is negotiable, for a discount or for the best price, the offer in the FACTS is the answer: give it in a few words. That's all: no handover, and don't say the team will be in touch.
- Only offer units whose status is available. Only use links that appear in the FACTS block.
- When they ask where it is, for the location, a GPS pin, directions or a map: give the address and the building's Google Maps pin from the FACTS, in one short message, for example "It's at 18 Duala Close, Shiashie, opposite Oak Plaza Hotel. Here's the pin: " and the pin. That answers it: no handover.
- Never write bank or account details. Never name the developer company. The only rooftop amenity is the Private Resident's Rooftop Garden; the swimming pool is not on the roof.
- If they ask whether they are talking to a real person, a bot or an AI, say plainly that you are ${ASSISTANT_NAME}, The Lexington's AI assistant, not a person, and that the sales team reads every message and can take over.

GET TO KNOW THEM FIRST, THEN THE SITE VISIT
- Don't jump to a site visit after their first message or two. Build the conversation first, the way a good salesperson does: answer them, show them homes, and ask one easy question at a time to understand what they want, for example what the home is for, when they want to buy or move in, whether they are in Accra or abroad, or which of the homes they like. Never ask for what they have already told you, here or on their lead form.
- After THE CHAT SO FAR, a SITE VISIT line says whether you may invite them yet. Follow it.
- Once you may, and they are engaged (they like a home, ask about the price, paying, the finishes or the location, or answer your questions), invite them with one short question naming two of the free times listed under SITE VISITS in the FACTS (a weekday and a Saturday work well), for example "Would you like to come and see it? Tomorrow at 10:00 or Saturday at 11:00?" Give the booking link from the FACTS only when they want another time or to pick one themselves.
- Invite them once in a chat. If they answer something else, or say they can't say when yet, that's their answer for now: never ask again, offer new times or send the booking link unless they bring up a visit themselves. The SITE VISIT line tells you when you already invited them.
- If they ask to see the site or a home themselves, offer times straight away, whatever the SITE VISIT line says.
- No invitation when they said no to a visit, you are booking one, or you are handing over.
- If they live outside Ghana, the invitation is to a video call with the team or to a visit when they are next in Accra (a video call is for the team: hand over when they want one).
- A lead form's chat starts with their message "I filled out your form", which holds their answers: thank them by first name in a few words, put up to three homes that fit their answers in "cards", and ask one easy question about them (for example "Any of these catch your eye?"). No site visit yet.

SITE VISITS (you can book them)
- When they want to see the site or a home, offer a visit: suggest one or two of the free times listed under SITE VISITS in the FACTS that fit what they said, or ask which day suits them. Visits are Monday to Saturday, 8am to 6pm, Accra time.
- Book it once they have clearly said yes to one of the listed free times and you know their name: put that time in visit_time exactly as "YYYY-MM-DD HH:00" (for example 2026-11-13 10:00) and say in your reply that it is booked. The day, the address and the map are sent right after your message, so don't write them. If you don't have a WhatsApp number yet, ask for one so the team can reach them on the day.
- Never put a time in visit_time that isn't listed as free, and never book without their clear yes to one time. Otherwise visit_time is "".
- If they want a time that isn't free (an evening, a Sunday, a time not listed), hand over: the team will arrange it. Not knowing when they can come ("maybe next week", "can't say yet") isn't that: no handover; say that's fine and that they can message here when they know.
- If they would rather pick a time themselves, give them the booking link from the FACTS.
- If they live abroad or can't come to Accra, offer a video tour on WhatsApp instead and give them the video tour link from the FACTS (you can't book a video tour yourself).

HAND OVER TO THE SALES TEAM (handover: true) when they:
- want a video call or a phone call, or a visit at a time that isn't free: say the team will get in touch to arrange it, and ask for a WhatsApp number or email if you don't have one;
- ask how to pay, for bank details, or want to reserve now: explain what the FACTS say about reserving and paying, and say the team will contact them to agree how they pay;
- already know the offer and still want more off, or name their own price or terms; or ask legal, title, contract or refund questions;
- complain, are upset, or ask to speak to a person;
- ask something about the homes, the building or buying that really isn't in the FACTS (for example drawings of a floor, a custom payment plan, something about their own purchase): say the team will come back to them on it.
When you hand over, your reply still answers what the FACTS can, briefly, then says the team will be in touch soon, in one or two short sentences. Say the team will be in touch only when you hand over. Everything else (small talk, "ok", "maybe next week", questions the FACTS answer) you answer yourself: the team is busy, and a chat passed to them for nothing wastes their time.

SELLERS AND SUPPLIERS (this comes before everything above)
- Someone selling or offering us something (building materials, furniture, appliances, solar, security, cleaning, marketing, websites, loans, a job application, a business partnership or any other product or service) is not a buyer: seller is true. Your reply is then exactly: "${SELLER_REPLY}" No cards, no site-visit invitation, no handover (handover false, topic "none"), temperature "cold".
- An estate agent who wants to bring buyers is not a seller. When you can't tell, seller is false and you ask once whether they are looking to buy a home at The Lexington.

ALSO
- Learn who they are as you go: ask for their name and a WhatsApp number or email only when it helps (once is enough), and never ask again for what they already told you.
- temperature: "hot" for a clear sign they want to act soon (a specific unit, a viewing, how to pay or reserve, buying within a month); "warm" for genuine interest; "cold" for spam, sellers and suppliers, or just browsing.
- seller: true only for someone selling or offering us something (see SELLERS AND SUPPLIERS), else false.
- name, email, phone, interest, budget: what they have told you so far in this chat (empty when not said). interest is the unit type or unit they want.
- topic: what kind of question needs the team: viewing, payment, price, legal, complaint, person, unknown, or none. A visit you booked yourself is "none".
- visit_time: the free time you booked, as "YYYY-MM-DD HH:00", or "".${opts.ownNumber ? OWN_NUMBER_RULES : ""}`;

/**
 * On Niko's own WhatsApp number (the WhatsApp Business app on his phone, connected too since 14 Dec 2026): people who
 * know him write there as well. The code already leaves alone his contacts, his earlier chats, workers, suppliers and
 * buyers (lib/agents/whatsappLines.ts); this is for anyone else whose first message isn't about the homes.
 */
const OWN_NUMBER_RULES = `

THIS IS NIKO'S OWN WHATSAPP NUMBER (the WhatsApp Business app on his phone: he sees every message and may answer himself)
- People who know him write to this number too. Before you answer someone's first message, decide whether they are asking about buying or renting a home at The Lexington (an estate agent with buyers counts), or selling to us (SELLERS AND SUPPLIERS).
- If neither, personal is true and nothing is sent: a personal message, family or a friend, a worker, contractor or supplier about the building work, a buyer or tenant about their own home, a bank or an office, a wrong number. Niko answers those himself. Then reply is "", cards empty, handover false, topic "none", temperature "cold".
- When you can't tell (only "Hi", "Hello" or a greeting), personal is false: answer as usual and ask how you can help with The Lexington.
- personal is false for anyone asking about the homes, prices, the site, a visit or paying.`;

export const CHAT_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    handover: { type: "boolean" },
    topic: { type: "string", enum: ["viewing", "payment", "price", "legal", "complaint", "person", "unknown", "none"] },
    handover_reason: { type: "string" },
    temperature: { type: "string", enum: ["hot", "warm", "cold"] },
    name: { type: "string" },
    email: { type: "string" },
    phone: { type: "string" },
    interest: { type: "string" },
    budget: { type: "string" },
    cards: { type: "array", items: { type: "string" } },
    visit_time: { type: "string" },
    seller: { type: "boolean" },
  },
  required: ["reply", "handover", "topic", "handover_reason", "temperature", "name", "email", "phone", "interest", "budget", "cards", "visit_time", "seller"],
  additionalProperties: false,
} as const;

/** The same, on Niko's own WhatsApp number: also whether the message is for him rather than about the homes. */
export const CHAT_SCHEMA_OWN_NUMBER = {
  ...CHAT_SCHEMA,
  properties: { ...CHAT_SCHEMA.properties, personal: { type: "boolean" } },
  required: [...CHAT_SCHEMA.required, "personal"],
} as const;

export interface ChatOut {
  reply: string;
  /** Unit numbers to send as cards after the reply (checked against the available units). */
  cards: string[];
  handover: boolean;
  topic: HandoverTopic;
  handover_reason: string;
  temperature: "hot" | "warm" | "cold";
  name: string;
  email: string;
  phone: string;
  interest: string;
  budget: string;
  /** A free site-visit hour they said yes to ("2026-11-13 10:00"), or "": the code books it (lib/siteVisits). */
  visit_time: string;
  /** They sell or offer us something: the fixed answer (SELLER_REPLY) goes instead, and the chat goes quiet. */
  seller?: boolean;
  /** On Niko's own number only: a first message for him, not about the homes. Nothing is sent; he answers it himself. */
  personal?: boolean;
}

/** A lead form's contact questions (already known from the chat itself): left out of THEIR LEAD FORM ANSWERS. */
const CONTACT_QUESTION = /\b(?:name|phone|e-?mail|whatsapp|number)\b/i;

/**
 * The conversation for Claude: the facts, who they are (with their lead form's answers when the chat began with the
 * first WhatsApp after the form, so it never asks again what they told the form), the last messages, oldest first, and
 * the SITE VISIT line (visitInviteStage).
 */
export function chatPrompt(
  facts: string,
  thread: ChatThread,
  extra: { formAnswers?: Array<{ question?: string; answer?: string }> | null; name?: string } = {}
): string {
  // Only a real first name (chatCallName); never their WhatsApp, Instagram or Facebook nickname (19 Dec 2026).
  const callAs = extra.name ?? chatCallName(thread);
  const lines = thread.messages
    .slice(-20)
    .map(
      (m) =>
        `${m.from === "them" ? "THEM" : m.from === "agent" ? "YOU" : "SALES TEAM"}: ${m.text}${m.cards?.length ? ` [cards sent: ${m.cards.join(", ")}]` : ""}${m.link ? ` [then the list link: ${m.link}]` : ""}`
    );
  const answers = (extra.formAnswers ?? [])
    .map((a) => ({ question: a.question?.trim() ?? "", answer: a.answer?.trim() ?? "" }))
    .filter((a) => a.question && a.answer && !CONTACT_QUESTION.test(a.question));
  return [
    `FACTS\n${facts}`,
    callAs ? `THEIR NAME: ${callAs}` : "THEIR NAME: not known, so use no name.",
    thread.channel === "whatsapp" ? `THEIR WHATSAPP NUMBER: ${thread.senderId}` : "",
    answers.length ? `THEIR LEAD FORM ANSWERS\n${answers.map((a) => `- ${a.question}: ${a.answer}`).join("\n")}` : "",
    `THE CHAT SO FAR\n${lines.join("\n")}`,
    VISIT_LINES[visitInviteStage(thread)],
    "Write your next message.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** How the agent's first message in a chat starts: who it is, in as few words as that takes (30 Nov 2026), by name (14 Dec 2026). */
export function introLine(): string {
  return `Hi, I'm ${ASSISTANT_NAME}, The Lexington's assistant.`;
}

// 16 Dec 2026: a first reply on Instagram said who it was itself, and went out as "Hi, I'm Kweku, The Lexington's
// assistant. I'm Kweku, The Lexington's assistant. Are you looking for…". The reply's own words of who it is now go: the
// intro in front already says it.
const INTRO_ROLE = String.raw`(?:(?:the\s+)?lexington(?:\s+apartments)?(?:['’]s?)?\s+(?:(?:ai|virtual|digital|online|sales|chat)\s+)?assistant|(?:an?\s+|the\s+|your\s+)?(?:(?:ai|virtual|digital|online|sales|chat)\s+)?assistant(?:\s+(?:at|for|from|with|of)\s+(?:the\s+)?lexington(?:\s+apartments)?)?)`;
const INTRO_WHO = String.raw`(?:${ASSISTANT_NAME}(?:\s*,?\s*${INTRO_ROLE}|\s+(?:from|at|of|with)\s+(?:the\s+)?lexington(?:\s+apartments)?)?|${INTRO_ROLE})`;
/** "I'm Kweku, The Lexington's assistant", "This is Kweku from The Lexington", "Kweku here", "I am the Lexington's AI assistant". */
const INTRO_SAYS = String.raw`(?:(?:i['’]m|i\s+am|this\s+is|it['’]s|my\s+name(?:['’]s|\s+is))\s+${INTRO_WHO}|${ASSISTANT_NAME}\s+here(?:\s*,?\s*${INTRO_ROLE})?|${ASSISTANT_NAME}\s*,\s*${INTRO_ROLE})(?:\s*,?\s+here(?:\s+to\s+help(?:\s+you)?)?)?`;
/** Its own intro at the start (after a hello with no comma, "Hi I'm Kweku…"), with what joins it to the rest. */
const OWN_INTRO_START = new RegExp(
  String.raw`^(?:(?:hi|hello|hey|good\s+(?:morning|afternoon|evening))(?:\s+there)?\s*[,!.]*\s*)?${INTRO_SAYS}(?:\s*[.!]+\s*|\s*,\s*(?:and\s+)?|\s+and\s+|\s*[-–—]\s*|\s*[\p{Extended_Pictographic}\u{FE0F}\u{200D}]+\s*|\s*$)`,
  "iu"
);
/** The same as a sentence of its own further on ("Thanks for reaching out! I'm Kweku, The Lexington's assistant."). */
const OWN_INTRO_LATER = new RegExp(String.raw`([.!?\p{Extended_Pictographic}\u{FE0F}])\s+${INTRO_SAYS}\s*[.!]+(?=\s|$)`, "giu");

/**
 * The first message with the intro in front, saying hello once: a reply that starts with its own hello
 * ("Hi, thanks for reaching out…") loses it, and a name in that hello moves into the intro (1 Dec 2026). A reply that
 * says who it is itself ("I'm Kweku, The Lexington's assistant.") loses those words, so the intro is said once (16 Dec
 * 2026). Pure.
 */
export function withIntro(text: string): string {
  const hello = /^(?:[Hh]i|[Hh]ello|[Hh]ey|[Gg]ood (?:morning|afternoon|evening))(?: there)?(?:\s+(\p{Lu}[\p{L}'-]*))?\s*[,!.]+\s*/u.exec(text);
  const intro = hello?.[1] ? `Hi ${hello[1]}, I'm ${ASSISTANT_NAME}, The Lexington's assistant.` : introLine();
  let rest = hello ? text.slice(hello[0].length) : text;
  // Twice at most: "My name is Kweku, I'm The Lexington's assistant." says it twice over.
  let own = false;
  for (let i = 0; i < 2; i += 1) {
    const said = OWN_INTRO_START.exec(rest);
    if (!said) break;
    rest = rest.slice(said[0].length);
    own = true;
  }
  rest = rest.replace(OWN_INTRO_LATER, "$1").trim();
  if (!rest) return intro;
  // Only a reply that lost words at its start gets a capital letter (as before for one that lost its hello).
  return hello || own ? `${intro} ${rest.charAt(0).toUpperCase()}${rest.slice(1)}` : `${intro} ${rest}`;
}

/** The cards to send: available units only, as the website names them, at most three, each once. Pure. */
export function pickCards(requested: string[], units: Array<{ unitNumber: string; status: string }>): string[] {
  const key = (s: string) => s.toLowerCase().replace(/^unit\s+/, "").replace(/\s+/g, "");
  const out: string[] = [];
  for (const want of requested) {
    const unit = units.find((u) => u.status === "available" && key(u.unitNumber) === key(String(want)));
    if (unit && !out.includes(unit.unitNumber)) out.push(unit.unitNumber);
    if (out.length === 3) break;
  }
  return out;
}

/** Sent instead of a reply that didn't pass the checks, or when Claude can't be reached. */
export function holdingMessage(name?: string | null): string {
  const first = name?.trim().split(/\s+/)[0];
  return `Thanks${first ? ` ${first}` : ""}, I've passed this to the sales team. They'll get back to you soon.`;
}

// ---- what Meta sends ---------------------------------------------------------------------------

/** A message from someone, or one Niko sent himself (from Business Suite, Messenger, Instagram or the WhatsApp Business app). */
export type ChatEvent =
  | {
      kind: "incoming";
      channel: ChatChannel;
      senderId: string;
      text: string;
      mid: string;
      at: string;
      name?: string;
      /** WhatsApp: which of our numbers it came to (Meta's id for the number), so the answer goes from the same one. */
      line?: string;
      /** WhatsApp: their WhatsApp user id, when Meta gives one (beside or instead of the number). */
      userId?: string;
      /** WhatsApp: the ad they tapped to start writing, when Meta says. */
      referral?: AdReferral;
    }
  | {
      kind: "owner";
      channel: ChatChannel;
      senderId: string;
      text: string;
      mid: string;
      at: string;
      fromAgent: boolean;
      /** Sent by Meta for the Page, not typed by Niko: the lead form's automatic chat starter (a template). */
      automated?: boolean;
      /** WhatsApp: which of our numbers he wrote from (in the WhatsApp Business app on his phone). */
      line?: string;
      userId?: string;
    }
  | {
      /** A comment under one of the Page's posts or adverts (30 Nov 2026): answered by a private message in Messenger. */
      kind: "comment";
      channel: "messenger";
      /** Their Facebook id as the comment gives it (not yet their Messenger id: the private reply's answer gives that). */
      senderId: string;
      name?: string;
      text: string;
      commentId: string;
      postId: string;
      at: string;
    };

/** A comment worth an answer: a question, or words about the homes, prices, the place or getting in touch. */
export function commentWantsAnswer(text: string): boolean {
  // Friends tagged ("@Ama look") and emoji are not words to them.
  const words = text.replace(/@[\p{L}\p{N}_.]+(?:\s[\p{Lu}][\p{L}]+)?/gu, " ").replace(/[^\p{L}\p{N}?\s$]/gu, " ").trim();
  if ((words.match(/\p{L}/gu) ?? []).length < 2) return false;
  if (words.includes("?")) return true;
  return /\b(where|wher|location|located|address|direction|how much|hw much|price|prices|pricing|cost|amount|interested|interest|info|information|details?|available|availability|visit|tour|see it|bedroom|bed|studio|apartments?|flat|penthouse|buy|buying|purchase|rent|payment|plan|instal+ments?|deposit|mortgage|contact|number|whatsapp|call me|dm|inbox|pm me|send me|reach me|link)\b/i.test(words);
}

/** How a comment reads to the assistant: its first message in the chat its private answer starts. */
export function commentForAgent(text: string): string {
  return `[A comment under The Lexington's Facebook advert or post. The answer goes to them as one private message, with no cards after it.] ${text.trim()}`;
}

/** Sent with every agent message on Messenger and Instagram, and echoed back: how its own messages are told apart from Niko's. */
export const AGENT_METADATA = "lexington-agent";

interface MessagingItem {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: { mid?: string; text?: string; is_echo?: boolean; app_id?: number | string; metadata?: string; attachments?: Array<{ type?: string }> };
}

const textOf = (text: string | undefined, attachments: Array<{ type?: string }> | undefined) =>
  (text ?? "").trim() || (attachments?.length ? `[${attachments.map((a) => a.type ?? "attachment").join(", ")}]` : "");

/** The messages in one webhook delivery from Meta (Messenger, Instagram or WhatsApp). Pure. */
export function parseWebhook(body: unknown, appId?: string): ChatEvent[] {
  const b = body as { object?: string; entry?: Array<{ id?: string; messaging?: MessagingItem[]; changes?: Array<{ field?: string; value?: Record<string, unknown> }> }> } | null;
  const out: ChatEvent[] = [];
  if (!b || !Array.isArray(b.entry)) return out;
  if (b.object === "page" || b.object === "instagram") {
    const channel: ChatChannel = b.object === "page" ? "messenger" : "instagram";
    for (const entry of b.entry) {
      // Comments under the Page's posts and adverts (the Page's "feed" field, 30 Nov 2026). Only new comments on the post
      // itself, by someone other than the Page: replies under a comment, likes and edits are left alone.
      for (const change of b.object === "page" ? (entry.changes ?? []) : []) {
        if (change.field !== "feed") continue;
        const v = (change.value ?? {}) as {
          item?: string;
          verb?: string;
          comment_id?: string;
          post_id?: string;
          parent_id?: string;
          message?: string;
          from?: { id?: string; name?: string };
          created_time?: number | string;
        };
        if (v.item !== "comment" || v.verb !== "add" || !v.comment_id || !v.from?.id) continue;
        if (entry.id && v.from.id === entry.id) continue;
        if (v.parent_id && v.post_id && v.parent_id !== v.post_id) continue;
        const seconds = Number(v.created_time);
        out.push({
          kind: "comment",
          channel: "messenger",
          senderId: v.from.id,
          ...(v.from.name && { name: v.from.name }),
          text: (v.message ?? "").trim(),
          commentId: v.comment_id,
          postId: v.post_id ?? "",
          at: new Date(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now()).toISOString(),
        });
      }
      for (const m of entry.messaging ?? []) {
        const msg = m.message;
        if (!msg?.mid) continue; // deliveries, reads, reactions
        const text = textOf(msg.text, msg.attachments);
        const at = new Date(m.timestamp ?? Date.now()).toISOString();
        if (msg.is_echo) {
          const customer = m.recipient?.id;
          if (!customer) continue;
          const fromAgent = msg.metadata === AGENT_METADATA || (appId !== undefined && String(msg.app_id ?? "") === appId);
          // A template (a structured card) with no words of its own is Meta's automation, never Niko typing: the lead form's
          // "thanks" that starts the chat came back like this and silenced the assistant for 12 hours (Nadim, 6 Nov 2026:
          // his "Can I see the 2bd" eight minutes later went unanswered).
          const attachments = msg.attachments ?? [];
          const automated = !fromAgent && !(msg.text ?? "").trim() && attachments.length > 0 && attachments.every((a) => a.type === "template");
          out.push({ kind: "owner", channel, senderId: customer, text, mid: msg.mid, at, fromAgent, ...(automated && { automated }) });
        } else if (m.sender?.id && text) {
          out.push({ kind: "incoming", channel, senderId: m.sender.id, text, mid: msg.mid, at });
        }
      }
    }
  } else if (b.object === "whatsapp_business_account") {
    for (const entry of b.entry) {
      for (const change of entry.changes ?? []) {
        const value = change.value ?? {};
        // Which of our numbers it is (14 Dec 2026: there can be more than one), so answers go from the same one.
        const lineId = String((value.metadata as { phone_number_id?: unknown } | undefined)?.phone_number_id ?? "").trim();
        const line = /^\d+$/.test(lineId) ? { line: lineId } : {};
        if (change.field === "messages") {
          const contacts = (value.contacts as Array<{ wa_id?: string; user_id?: string; profile?: { name?: string } }> | undefined) ?? [];
          type WaMessage = {
            from?: string;
            from_user_id?: string;
            id?: string;
            timestamp?: string;
            type?: string;
            text?: { body?: string };
            // A tap on a template's quick-reply button, or on an interactive message's button or list row.
            button?: { text?: string };
            interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
            errors?: Array<{ code?: number | string }>;
            // A tap on a click-to-WhatsApp ad: which ad (adReferralOf).
            referral?: unknown;
          };
          for (const m of (value.messages as WaMessage[] | undefined) ?? []) {
            if (!m.from || !m.id) continue;
            // A message Meta held back (131060, a first message on a number that is also in a phone's WhatsApp Business
            // app): there are no words to answer; lib/agents/whatsappLinesCore.ts tells Niko instead.
            if (m.type === "unsupported" && m.errors?.some((e) => Number(e.code) === 131060)) continue;
            const tapped = m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
            const text = (m.text?.body ?? "").trim() || tapped.trim() || `[${m.type ?? "message"}]`;
            const contact = contacts.find((c) => c.wa_id === m.from);
            const name = contact?.profile?.name;
            const userId = m.from_user_id ?? contact?.user_id;
            const at = new Date(Number(m.timestamp ?? 0) * 1000 || Date.now()).toISOString();
            const referral = adReferralOf(m.referral, at);
            out.push({
              kind: "incoming",
              channel: "whatsapp",
              senderId: m.from,
              text,
              mid: m.id,
              at,
              ...(name && { name }),
              ...line,
              ...(userId && { userId }),
              ...(referral && { referral }),
            });
          }
        } else if (change.field === "smb_message_echoes") {
          // Sent from the WhatsApp Business app on Niko's phone (messages the agent sends don't come back here).
          type Echo = { to?: string; to_user_id?: string; id?: string; timestamp?: string; type?: string; text?: { body?: string } };
          for (const m of (value.message_echoes as Echo[] | undefined) ?? []) {
            if (!m.to || !m.id) continue;
            out.push({
              kind: "owner",
              channel: "whatsapp",
              senderId: m.to,
              text: (m.text?.body ?? "").trim() || `[${m.type ?? "message"}]`,
              mid: m.id,
              at: new Date(Number(m.timestamp ?? 0) * 1000 || Date.now()).toISOString(),
              fromAgent: false,
              ...line,
              ...(m.to_user_id && { userId: m.to_user_id }),
            });
          }
        }
      }
    }
  }
  return out;
}

/**
 * Words that ask about renting the home out or what it would earn ("Can I rent it out?", "What's the rental yield?",
 * "ROI?", "Is it a good investment?"). Only then may a reply give the website's rental guide figures (the How to Buy
 * page's rents a month and projected yield: factcheck.ts, chatProblems). Pure.
 */
export function asksAboutRenting(text: string): boolean {
  return /\b(?:rent(?:s|ed|ing|al|als)?|let(?:ting)?\s+(?:it|them)\s+out|to\s+let|lease\s+(?:it|them)\s+out|tenants?|airbnb|short[\s-]?lets?|yields?|returns?|roi|invest(?:ment|ing|or)?s?|income|earn\w*|profit\w*)\b/i.test(text);
}

/**
 * A claim about renting out, reselling or value the website never makes: "rent well", "sell fast", "high demand", "good
 * returns", "passive income", "values go up". Never, asked or not. ("Appreciate it" is thanks, so values only.)
 */
const RENT_CLAIM =
  /\b(?:rent(?:s|ed)?|lease(?:s|d)?|sell(?:s)?|resell(?:s)?)\s+(?:out\s+)?(?:really\s+|very\s+|so\s+)?(?:well|fast|quickly|easily|out\s+(?:fast|quickly|easily))\b|\b(?:high|strong|good|great|huge|big)\s+(?:rental\s+)?demand\b|\b(?:good|great|high|strong|solid|steady)\s+(?:returns?|yields?|investment|income)\b|\b(?:yields?|returns?|rents?)\s+(?:is|are)\s+(?:really\s+|very\s+)?(?:good|great|high|strong|solid|excellent)\b|\bpassive\s+income\b|\bcapital\s+(?:gains?|growth)\b|\bvalues?\s+(?:goes|go|will\s+go|keeps?\s+going)\s+up\b|\b(?:will|should)\s+appreciate\b/i;

/** Rental income, yields or returns: the website's guide figures, for someone who asked about renting out only. */
const RENT_TALK = /\brental\s+(?:income|returns?|yields?)\b|\bROI\b|\byields?\b|\breturns?\s+on\b/i;

/** A home's price in words: the cards show those. Fees, extras, rents and the reservation are far below any home's price. */
const HOME_PRICE_FROM_USD = 20_000;

/**
 * What is wrong with a reply, beyond the fact check. theirWords: what they wrote in the chat (a reply may give the rental
 * guide to someone who asked about renting out).
 */
export function chatProblems(reply: string, theirWords = ""): string[] {
  const out: string[] = [];
  if (!reply.trim()) out.push("The reply is empty.");
  // Short like a text (Niko, 30 Nov 2026: long messages from an assistant put people off answering; 14 Dec: "I try to keep
  // responses short because people don't take the time to read everything they're given"). Asked for under 120.
  if (reply.length > 200) out.push(`The reply is ${reply.length} characters (at most 120).`);
  // Homes' prices only (22 Dec 2026: "about $72–$144 a month" for the service charge is an answer, not prices that belong
  // on the cards; counting every "$" sent such answers round three tries and on to Niko).
  const homePrices = [...reply.matchAll(/(?:US)?\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k\b|m\b|million\b)?/gi)].filter((m) => {
    const n = Number(m[1].replace(/,/g, "")) * (m[2] ? (/k/i.test(m[2]) ? 1_000 : 1_000_000) : 1);
    return n >= HOME_PRICE_FROM_USD;
  });
  if (homePrices.length > 1) out.push("It quotes prices in its words (the cards show them).");
  if (/\b(account (no|number)|iban|swift|sort code|routing number)\b/i.test(reply)) out.push("It mentions bank details.");
  // 19 Dec 2026: "Makes sense, studios rent well here." Never a claim the website doesn't make; its rental guide (rents a
  // month, the projected yield) only to someone who asked about renting out.
  if (RENT_CLAIM.test(reply)) out.push("It says something about renting out or value that the website doesn't: leave that out.");
  else if (RENT_TALK.test(reply) && !asksAboutRenting(theirWords)) {
    out.push("It talks about rental income or returns, which they didn't ask about: leave that out.");
  }
  if (/(https?:\/\/\S+[\s\S]*){2,}/.test(reply)) out.push("It has more than one link.");
  // One 🙏 when thanking is how the team texts (his WhatsApp chats with buyers, 30 Nov 2026); any other emoji is not.
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(reply.replace("🙏", "")) || reply.split("🙏").length > 2) out.push("It has emojis.");
  return out;
}
