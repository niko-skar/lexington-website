import styles from "@/components/crm/Crm.module.css";
import { WhatsAppChats } from "@/components/crm/WhatsAppChats";
import { requireAdminPage } from "@/lib/auth/requireAdmin";
import { isWhatsAppChatId, whatsAppChatList, whatsAppChatPage } from "@/lib/whatsappChats";

export const metadata = {
  title: "WhatsApp | The Lexington",
};

type Params = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

// Every chat on The Lexington's WhatsApp number in one place (Niko, 15 Dec 2026; components/crm/WhatsAppChats.tsx). The
// app has the same screen as Customers' WhatsApp tab.
export default async function WhatsAppPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdminPage();
  const chat = one((await searchParams).chat);
  const [list, page] = await Promise.all([whatsAppChatList(), isWhatsAppChatId(chat) ? whatsAppChatPage(chat) : null]);

  return (
    <main className={styles.crmPage}>
      <div className={styles.toolbar}>
        <h1 className={styles.toolbarTitle}>WhatsApp</h1>
        <p className={styles.sectionHint}>Every chat on The Lexington&apos;s WhatsApp number, newest first. Times are Ghana time (GMT).</p>
      </div>
      <WhatsAppChats initialList={list} initialChat={page} base="/admin/whatsapp" office prospectBase="/admin/crm/" />
    </main>
  );
}
