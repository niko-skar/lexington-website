import "server-only";

import { CHAT_SWITCH_ID, chatAgentOn, handBackToAssistant, sendWhatsAppByHand } from "@/lib/agents/chat";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { VISIT_PREFIX } from "@/lib/siteVisits/store";
import {
  chatPage,
  chatRows,
  type ChatListData,
  type ChatPageData,
  type ComingVisit,
  type KwekuState,
  type ThreadDoc,
  type ThreadSummary,
} from "@/lib/whatsappChatsCore";

// The WhatsApp page's reads (Niko, 15 Dec 2026: "i want to see all the chats that the new phone number is responding to
// ... all in one place"; the rules are in lib/whatsappChatsCore.ts). Every chat on The Lexington's own WhatsApp number:
// the ones the assistant keeps in `chat.whatsapp.<number>` (`chat-dev.` off the live site, lib/agents/chat.ts), from its
// number only. A chat on Niko's own number (once it is connected too, 14 Dec 2026) is his, in the app on his phone.

const PREFIX = `${process.env.VERCEL_ENV === "production" ? "chat" : "chat-dev"}.whatsapp.`;
const ID_RE = /^[A-Za-z0-9_.-]{1,80}$/;

/** A WhatsApp chat's id on this copy of the site (the live chats on the live site, the test ones on a test copy). */
export const isWhatsAppChatId = (id: string) => ID_RE.test(id) && id.startsWith(PREFIX) && id.length > PREFIX.length;

/** The Lexington's number (Meta's id for it). A chat without one is from before 14 Dec 2026 or our first message: ours. */
const ourLine = () => process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "";
const OURS = `($line == "" || !defined(line) || line == null || line == "" || line == $line)`;

/** The assistant on, paused on the Connect page (read with the chats, one request), or switched off. */
const kwekuState = (paused: unknown): KwekuState => (!chatAgentOn() ? "off" : paused === true ? "paused" : "on");

const VISITS = `*[_type == "siteVisit" && string::startsWith(_id, $vp) && status == "booked" && slot >= $today]{ threadId, leadId, slot, kind }`;
const todayOf = (nowMs: number) => new Date(nowMs).toISOString().slice(0, 10);

/** Every chat, newest first, with what's waiting and what's booked. */
export async function whatsAppChatList(nowMs = Date.now()): Promise<ChatListData> {
  const read = await getBuyersClient().fetch<{ threads: ThreadSummary[]; visits: ComingVisit[]; paused: unknown }>(
    `{
      "threads": *[_type == "chatThread" && channel == "whatsapp" && string::startsWith(_id, $prefix) && ${OURS}] | order(_updatedAt desc)[0...500]{
        _id, senderId, name, leadId, handedOver, takenOver, optedOut, seller,
        "fromAd": defined(adReferral),
        "first": messages[0]{ from, text, at, template },
        "last": messages[-1]{ from, text, at, cards, link, template },
        "lastTheirsAt": messages[from == "them"][-1].at,
        "lastAgentAt": messages[from == "agent"][-1].at,
        "lastOwnerAt": messages[from == "owner"][-1].at,
        "theirs": count(messages[from == "them"]),
        "leadName": *[_type == "lead" && _id == ^.leadId][0].name
      },
      "visits": ${VISITS},
      "paused": *[_id == $switch][0].paused
    }`,
    { prefix: PREFIX, line: ourLine(), vp: VISIT_PREFIX, today: todayOf(nowMs), switch: CHAT_SWITCH_ID }
  );
  return { rows: chatRows(read.threads ?? [], read.visits ?? []), kweku: kwekuState(read.paused), now: new Date(nowMs).toISOString() };
}

/** One chat, all of it (the newest 80 messages the assistant keeps), or null when there's no such chat. */
export async function whatsAppChatPage(id: string, nowMs = Date.now()): Promise<ChatPageData | null> {
  if (!isWhatsAppChatId(id)) return null;
  const read = await getBuyersClient().fetch<{ thread: ThreadDoc | null; visits: ComingVisit[]; paused: unknown }>(
    `{
      "thread": *[_type == "chatThread" && _id == $id && channel == "whatsapp" && ${OURS}][0]{
        _id, senderId, name, leadId, handedOver, takenOver, ownerActiveUntil, optedOut, seller, lockedUntil, followedUpAt,
        "fromAd": defined(adReferral),
        "adHeadline": adReferral.headline,
        messages[]{ _key, from, text, at, cards, link, template, image, by },
        "leadName": *[_type == "lead" && _id == ^.leadId][0].name
      },
      "visits": ${VISITS},
      "paused": *[_id == $switch][0].paused
    }`,
    { id, line: ourLine(), vp: VISIT_PREFIX, today: todayOf(nowMs), switch: CHAT_SWITCH_ID }
  );
  if (!read.thread) return null;
  return chatPage(read.thread, read.visits ?? [], kwekuState(read.paused), nowMs);
}

/** Whether a chat is one this page shows (on The Lexington's number, not another one connected later). */
async function isOurChat(id: string): Promise<boolean> {
  return getBuyersClient().fetch<boolean>(`count(*[_type == "chatThread" && _id == $id && channel == "whatsapp" && ${OURS}]) > 0`, { id, line: ourLine() });
}

/** A message typed on the page: from The Lexington's number, as the WhatsApp box on a prospect's page sends it. */
export async function replyInWhatsAppChat(id: string, text: string, by: string): Promise<{ ok: true; page: ChatPageData | null } | { ok: false; error: string }> {
  if (!isWhatsAppChatId(id) || !(await isOurChat(id))) return { ok: false, error: "That chat isn't here." };
  const sent = await sendWhatsAppByHand(id, text, by);
  if (!sent.ok) return sent;
  return { ok: true, page: await whatsAppChatPage(id) };
}

/**
 * "Hand back to Kweku" (16 Dec 2026): the assistant answers this chat again. `answering`: their last words still wait,
 * and the caller has the assistant answer them now (answerWaiting, after the page has its answer).
 */
export async function handBackWhatsAppChat(id: string, by: string): Promise<{ ok: true; answering: boolean; page: ChatPageData | null } | { ok: false; error: string }> {
  if (!isWhatsAppChatId(id) || !(await isOurChat(id))) return { ok: false, error: "That chat isn't here." };
  const back = await handBackToAssistant(id, by);
  if (!back.ok) return back;
  return { ok: true, answering: back.answering, page: await whatsAppChatPage(id) };
}
