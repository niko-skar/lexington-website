import { TodoError, errorResponse, readJson, requireTodoUser } from "@/lib/todo/server";
import { isWhatsAppChatId, replyInWhatsAppChat, whatsAppChatList, whatsAppChatPage } from "@/lib/whatsappChats";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/whatsapp-chats: every chat on The Lexington's WhatsApp number, newest first (the WhatsApp page, 15 Dec 2026);
 * GET /api/whatsapp-chats?id=<chat>: one chat, all of it. The office (the admin pages, or the app), or a login the office
 * gave Customers to, as for the prospects.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    await requireTodoUser(false, "whatsapp");
    const id = new URL(request.url).searchParams.get("id");
    if (id !== null) {
      if (!isWhatsAppChatId(id)) throw new TodoError(400, "That isn't a WhatsApp chat.");
      const page = await whatsAppChatPage(id);
      if (!page) throw new TodoError(404, "That chat is no longer here.");
      return Response.json(page, { headers: NO_STORE });
    }
    return Response.json(await whatsAppChatList(), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * POST /api/whatsapp-chats { id, text }: a message typed on the page, from The Lexington's number (within 24 hours of
 * their last message, WhatsApp's rule); the assistant then stays out of that chat for 12 hours. Answers the chat again.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const me = await requireTodoUser(false, "whatsapp");
    const body = await readJson(request);
    const id = typeof body.id === "string" ? body.id : "";
    const text = typeof body.text === "string" ? body.text.trim().slice(0, 4000) : "";
    if (!isWhatsAppChatId(id)) throw new TodoError(400, "That isn't a WhatsApp chat.");
    if (!text) throw new TodoError(400, "Write the message first.");
    const sent = await replyInWhatsAppChat(id, text, me.kind === "admin" ? "you" : me.name);
    if (!sent.ok) throw new TodoError(409, sent.error);
    return Response.json({ page: sent.page }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}
