import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SiteApp } from "@/components/todo/SiteApp";
import { TodoSignIn } from "@/components/todo/TodoSignIn";
import type { WhatsAppData } from "@/components/todo/WhatsAppApp";
import { getTodoUser } from "@/lib/todo/server";
import { isWhatsAppChatId, whatsAppChatList, whatsAppChatPage } from "@/lib/whatsappChats";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "WhatsApp | The Lexington" };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

/**
 * The chats on The Lexington's WhatsApp number in the app (15 Dec 2026): Customers' WhatsApp tab, the same as the admin
 * pages' /admin/whatsapp. The office, and a login the office gave Customers to.
 */
export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getTodoUser();
  if (!me) return <TodoSignIn next="/todo/whatsapp" />;
  if (!me.sections.includes("whatsapp")) redirect("/todo");
  const chat = one((await searchParams).chat);
  let whatsapp: WhatsAppData | null = null;
  try {
    const [list, page] = await Promise.all([whatsAppChatList(), isWhatsAppChatId(chat) ? whatsAppChatPage(chat) : null]);
    whatsapp = { list, chat: page };
  } catch (error) {
    console.error("[whatsapp] load failed:", error instanceof Error ? error.message : error);
  }
  return <SiteApp me={me} section="whatsapp" initial={whatsapp ? { whatsapp } : {}} startedOffline={!whatsapp} />;
}
