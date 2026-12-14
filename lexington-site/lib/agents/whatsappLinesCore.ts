import { createHash } from "node:crypto";

/**
 * NIKO'S OWN WHATSAPP ON THE ASSISTANT TOO (14 Dec 2026: "yes start option 1 on my main number" ... "i still want the
 * coexist thing so i can natively answer messages and check on things easily"). A number that stays in the WhatsApp
 * Business app on his phone can also be on Meta's API (Meta calls it coexistence; connected once from the Connect page
 * through Meta's sign-up window). Every message to it then comes to the website as well, his own replies from the phone
 * come back as copies, and Meta sends his contacts and his last 180 days of chats, once. The assistant answers only new
 * people asking about the homes there: never his contacts, anyone he chatted with before, anyone he writes to first, a
 * worker, a supplier or a buyer. Off on a number until he switches it on, after his contacts and chats have arrived.
 *
 * Pure, so every rule can be tested; lib/agents/whatsappLines.ts keeps the numbers and talks to Meta.
 */

/** One of The Lexington's WhatsApp numbers connected from the Connect page. */
export interface WhatsAppLine {
  _key: string;
  /** Meta's id for the number (a webhook's metadata.phone_number_id): replies to a chat go from the number it came to. */
  phoneId: string;
  /** The account the number is in (Meta's "Messaging account"). */
  wabaId: string;
  /** As WhatsApp shows it ("+233 20 000 0000"). */
  display: string;
  /** Its name on WhatsApp, as Meta has it. */
  name?: string | null;
  /** Also in the WhatsApp Business app on a phone: the assistant stays out of his own chats there. */
  app: boolean;
  /** The assistant answers new people on this number. Off until he switches it on. */
  assistant: boolean;
  connectedAt: string;
  /** When Meta was asked for the phone's contacts, and for its chats (each may be asked once only). */
  contactsAskedAt?: string | null;
  historyAskedAt?: string | null;
  /** How far Meta is with sending the chats, 0 to 100, or "declined" when he chose not to share them. */
  history?: number | "declined" | null;
  /** How many contacts and chats have arrived. */
  contacts?: number;
  chats?: number;
  /** He took the number off the API (in the app: Settings, Account, Business Platform, Disconnect). */
  disconnectedAt?: string | null;
  /** What went wrong while connecting, in Meta's words. */
  problem?: string | null;
}

/** What a webhook delivery says about the numbers themselves, beside the messages (those are lib/agents/chatCore.ts). */
export type LineEvent =
  /** People the assistant must leave alone on that number: his contacts, the chats in his history. */
  | { kind: "known"; phoneId: string; ids: string[]; source: "contacts" | "history"; contacts: number; chats: number; progress?: number }
  /** He chose not to share his chats (Meta's error 2593109). */
  | { kind: "historyDeclined"; phoneId: string }
  /** The number was taken off the API (Meta's account_update, PARTNER_REMOVED). */
  | { kind: "disconnected"; wabaId: string; reason: string }
  /**
   * Someone wrote, but Meta didn't pass the message on (error 131060): it happens with a first message, often from an
   * advert that opens WhatsApp. The message is only in the app on his phone.
   */
  | { kind: "unseen"; phoneId: string; from: string; at: string };

type Change = { field?: string; value?: Record<string, unknown> };

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** The numbers and user ids of one person in Meta's words (both may be there; either may be missing). */
function personIds(...values: unknown[]): string[] {
  return [...new Set(values.map(str).filter(Boolean))];
}

/** Everything about the numbers in one webhook delivery. Pure. */
export function parseLineEvents(body: unknown): LineEvent[] {
  const b = body as { object?: string; entry?: Array<{ id?: string; changes?: Change[] }> } | null;
  const out: LineEvent[] = [];
  if (!b || b.object !== "whatsapp_business_account" || !Array.isArray(b.entry)) return out;
  for (const entry of b.entry) {
    for (const change of entry.changes ?? []) {
      const value = (change.value ?? {}) as Record<string, unknown>;
      const phoneId = str((value.metadata as { phone_number_id?: unknown } | undefined)?.phone_number_id);
      if (change.field === "smb_app_state_sync" && phoneId) {
        // His contacts: the whole address book once, then each one he adds or changes. One he removes stays known.
        type Sync = { type?: string; action?: string; contact?: { phone_number?: unknown; user_id?: unknown } };
        const ids: string[] = [];
        let contacts = 0;
        for (const s of (value.state_sync as Sync[] | undefined) ?? []) {
          if (s.type !== "contact" || s.action === "remove" || !s.contact) continue;
          const theirs = personIds(s.contact.phone_number, s.contact.user_id);
          if (!theirs.length) continue;
          ids.push(...theirs);
          contacts += 1;
        }
        if (ids.length) out.push({ kind: "known", phoneId, ids: [...new Set(ids)], source: "contacts", contacts, chats: 0 });
      } else if (change.field === "history" && phoneId) {
        type Thread = { id?: unknown; context?: { wa_id?: unknown; user_id?: unknown } };
        type History = { metadata?: { progress?: unknown }; threads?: Thread[]; errors?: Array<{ code?: unknown }> };
        for (const h of (value.history as History[] | undefined) ?? []) {
          if (h.errors?.some((e) => Number(e.code) === 2593109)) {
            out.push({ kind: "historyDeclined", phoneId });
            continue;
          }
          const ids: string[] = [];
          let chats = 0;
          for (const t of h.threads ?? []) {
            const theirs = personIds(t.id, t.context?.wa_id, t.context?.user_id);
            if (!theirs.length) continue;
            ids.push(...theirs);
            chats += 1;
          }
          const progress = Number(h.metadata?.progress);
          out.push({
            kind: "known",
            phoneId,
            ids: [...new Set(ids)],
            source: "history",
            contacts: 0,
            chats,
            ...(Number.isFinite(progress) && { progress: Math.max(0, Math.min(100, progress)) }),
          });
        }
      } else if (change.field === "account_update") {
        const event = str(value.event);
        const wabaId = str((value.waba_info as { waba_id?: unknown } | undefined)?.waba_id) || str(entry.id);
        if (event === "PARTNER_REMOVED" && wabaId) {
          const why = str((value.disconnection_info as { reason?: unknown } | undefined)?.reason);
          out.push({ kind: "disconnected", wabaId, reason: why || "taken off the API" });
        }
      } else if (change.field === "messages" && phoneId) {
        type Unsupported = { from?: unknown; type?: unknown; timestamp?: unknown; errors?: Array<{ code?: unknown }> };
        for (const m of (value.messages as Unsupported[] | undefined) ?? []) {
          if (m.type !== "unsupported" || !m.errors?.some((e) => Number(e.code) === 131060)) continue;
          const from = str(m.from);
          if (!from) continue;
          const seconds = Number(m.timestamp);
          out.push({ kind: "unseen", phoneId, from, at: new Date(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.now()).toISOString() });
        }
      }
    }
  }
  return out;
}

/**
 * The private mark of one number or WhatsApp user id in the list of people the assistant leaves alone: the list keeps no
 * numbers, only these (his contacts' numbers stay on his phone). The same person always gives the same mark, written
 * with or without "+", spaces or dashes.
 */
export function knownKey(id: string): string {
  const raw = id.trim();
  const phoneLike = /^[+\d\s().-]+$/.test(raw);
  const norm = phoneLike ? raw.replace(/\D/g, "") : `u:${raw}`;
  return createHash("sha256").update(`lexington-wa-known:${norm}`).digest("base64url").slice(0, 16);
}

/** A number written the local way or the international way, as its last nine digits (how a worker's or a supplier's number is matched). */
export function lastNine(phone: string | null | undefined): string {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : "";
}

/** Whether the chats have all arrived (or he chose not to share them): only then is it safe to switch the assistant on. */
export function historyDone(line: WhatsAppLine): boolean {
  return line.history === "declined" || (typeof line.history === "number" && line.history >= 100);
}

/** The number in plain words for the Connect page. */
export function lineWords(line: WhatsAppLine): string {
  if (line.disconnectedAt) return `Taken off the API on ${line.disconnectedAt.slice(0, 10)}: the assistant no longer sees it.`;
  const parts: string[] = [];
  if (line.app) {
    parts.push(`${line.contacts ?? 0} contact${line.contacts === 1 ? "" : "s"} and ${line.chats ?? 0} chat${line.chats === 1 ? "" : "s"} from the phone so far`);
    if (line.history === "declined") parts.push("you chose not to share the chats, so only your contacts are known");
    else if (typeof line.history === "number") parts.push(line.history >= 100 ? "all the chats have arrived" : `the chats are ${line.history}% there`);
    else if (line.historyAskedAt) parts.push("the chats haven't started arriving yet");
    else parts.push("the chats haven't been asked for yet");
  }
  parts.push(line.assistant ? "the assistant answers new people here" : "the assistant is OFF here");
  return `${parts.join("; ")}.`;
}

/**
 * The website's small Meta app that runs the sign-up window (Lexington Connect, made 14 Dec 2026 in The Lexington
 * Apartments' business, kept apart from Lexington Publisher so Meta's review of one never touches the other), and its
 * sign-up setting ("WhatsApp embedded sign-up configuration with 60-day expiry token"). Public ids, not secrets.
 */
export const CONNECT_APP_ID = "29643236125288507";
export const CONNECT_CONFIG_ID = "2202996783633744";
