import { after } from "next/server";

import { handleChatEvent, signatureValid } from "@/lib/agents/chat";
import { parseWebhook } from "@/lib/agents/chatCore";
import { recordWhatsAppStatuses } from "@/lib/agents/whatsapp";
import { parseStatuses } from "@/lib/agents/whatsappCore";
import { handleLineEvents } from "@/lib/agents/whatsappLines";
import { parseLineEvents } from "@/lib/agents/whatsappLinesCore";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Where Meta delivers the Page's Messenger and Instagram messages, and The Lexington's WhatsApp
 * number's (Cloud API, 26 Nov 2026: its messages and its delivery reports), set up on the
 * dashboard's Connect page and the app's WhatsApp settings.
 * GET: Meta checks the address with the verify token (META_WEBHOOK_VERIFY_TOKEN).
 * POST: each delivery, signed with the app secret (META_APP_SECRET); anything not signed by Meta
 * is refused. It answers at once (Meta wants that within seconds) and the chat agent works after.
 * Since 14 Dec 2026 also Niko's own number once it is connected too (lib/agents/whatsappLines.ts): his replies from the
 * phone, his contacts and his chat history, which arrive in big deliveries (hence the larger limit).
 */

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();
  if (token && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === token) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  const secret = process.env.META_APP_SECRET?.trim();
  if (!secret) return new Response("Not set up", { status: 503 });
  const raw = await request.text();
  // A delivery of his chat history can hold thousands of messages; Vercel itself takes up to 4.5 MB.
  if (raw.length > 4_500_000) return new Response("Too big", { status: 413 });
  if (!signatureValid(raw, request.headers.get("x-hub-signature-256"), secret)) return new Response("Bad signature", { status: 401 });
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Not JSON", { status: 400 });
  }
  const events = parseWebhook(body, process.env.META_APP_ID?.trim() || undefined);
  const statuses = parseStatuses(body);
  const lineEvents = parseLineEvents(body);
  if (events.length || statuses.length || lineEvents.length) {
    after(async () => {
      // What arrives about the numbers first (his contacts, his chats): the messages are then checked against it.
      await handleLineEvents(lineEvents);
      for (const event of events) await handleChatEvent(event);
      await recordWhatsAppStatuses(statuses);
    });
  }
  return new Response("EVENT_RECEIVED", { status: 200 });
}
