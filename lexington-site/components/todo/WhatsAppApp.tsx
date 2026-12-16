"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";

import { ToastProvider } from "@/components/crm/Toasts";
import { WhatsAppChats } from "@/components/crm/WhatsAppChats";
import type { TodoMe } from "@/lib/todo/shared";
import type { ChatListData, ChatPageData } from "@/lib/whatsappChatsCore";
import { AccessSheet } from "./AccessSheet";
import c from "./Customers.module.css";
import { hasNavBar, SiteHeader, SiteMenu } from "./SiteChrome";
import styles from "./Todo.module.css";

// The chats on The Lexington's WhatsApp number inside the app: Customers' WhatsApp tab (Niko, 15 Dec 2026: "i want to
// see all the chats that the new phone number is responding to ... all in one place"). The same screen as the admin
// pages' /admin/whatsapp (components/crm/WhatsAppChats.tsx), with the app's header, colours and bar.

export interface WhatsAppData {
  list: ChatListData;
  /** The chat the address opened (?chat=). */
  chat?: ChatPageData | null;
}

const countsOf = (list: ChatListData) => {
  const talking = list.rows.filter((r) => r.replied).length;
  // Handed over by Kweku, or an answer in a chat the team took over (16 Dec 2026).
  const needs = list.rows.filter((r) => r.needsYou || r.wroteBack).length;
  return `${needs ? `${needs} waiting for you · ` : ""}${talking} talking · ${list.rows.length} chats`;
};

export function WhatsAppApp({
  me,
  active,
  initial,
  startedOffline,
  fresh,
  tabs,
  ask = null,
  onPath,
  onProspect,
}: {
  me: TodoMe;
  active: boolean;
  initial: WhatsAppData | null;
  startedOffline: boolean;
  /** The figures came with the page just now (no need to ask again at once). */
  fresh: boolean;
  tabs?: React.ReactNode;
  /** A chat asked for from outside (a prospect's page). */
  ask?: { id: string | null; at: number } | null;
  /** The part's own address (the list, or a chat), for the bar to come back to. */
  onPath: (path: string) => void;
  /** Opens a prospect's page in the app's Prospects tab. */
  onProspect?: (leadId: string) => void;
}) {
  const [sub, setSub] = useState(() => (initial ? countsOf(initial.list) : "Loading…"));
  const [status, setStatus] = useState({ offline: startedOffline, signedOut: false });
  const [menuOpen, setMenuOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [refreshAsk, setRefreshAsk] = useState(0);
  const onList = useCallback((list: ChatListData) => setSub(countsOf(list)), []);

  // On a phone a chat's top bar stays on screen just under the app's header: its height, kept up to date.
  const mainRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const main = mainRef.current;
    const header = main?.parentElement?.querySelector<HTMLElement>(":scope > header");
    const box = main?.firstElementChild as HTMLElement | null | undefined;
    if (!header || !box) return;
    const fit = () => box.style.setProperty("--wa-top", `${header.offsetHeight}px`);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(header);
    return () => watch.disconnect();
  }, []);

  return (
    <>
      <SiteHeader eyebrow="Customers" title="WhatsApp" sub={sub} onMenu={() => setMenuOpen(true)}>
        {tabs}
      </SiteHeader>
      {status.signedOut && (
        <div className={styles.banner} role="alert">
          {/* A whole new page on purpose: it brings the sign-in. */}
          You&rsquo;ve been signed out. <a href="/todo/whatsapp">Sign in again</a>
        </div>
      )}
      {status.offline && !status.signedOut && (
        <div className={styles.banner} role="status">
          No signal: showing the chats as they were.
        </div>
      )}
      <main ref={mainRef} className={`${styles.main} ${c.main}`}>
        <div className={`${c.crmApp} ${c.whatsApp} ${hasNavBar(me) ? c.withBar : ""}`}>
          <ToastProvider>
            <WhatsAppChats
              initialList={initial?.list ?? null}
              initialChat={initial?.chat ?? null}
              base="/todo/whatsapp"
              office={me.kind === "admin"}
              prospectBase="/todo/customers/"
              onProspect={onProspect}
              active={active}
              fresh={fresh}
              onPath={onPath}
              onList={onList}
              onStatus={setStatus}
              ask={ask}
              refreshAsk={refreshAsk}
            />
          </ToastProvider>
        </div>
      </main>
      {menuOpen && <SiteMenu me={me} onClose={() => setMenuOpen(false)} onRefresh={() => setRefreshAsk((n) => n + 1)} onLogins={() => setAccessOpen(true)} />}
      {accessOpen && <AccessSheet onClose={() => setAccessOpen(false)} />}
    </>
  );
}
