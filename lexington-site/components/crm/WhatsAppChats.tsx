"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { startPolling } from "@/components/todo/api";
import { dayLabel } from "@/lib/siteVisits/shared";
import type { Came, ChatListData, ChatPageData, ChatRow, ShownMessage } from "@/lib/whatsappChatsCore";
import crm from "./Crm.module.css";
import { useToast } from "./Toasts";
import s from "./WhatsAppChats.module.css";

// THE WHATSAPP PAGE (Niko, 15 Dec 2026: "i want to see all the chats that the new phone number is responding to, where
// can i do that all in one place?" ... "yes build it but only for whatsapp"). Every chat on The Lexington's WhatsApp
// number, newest first; a chat opens like one in WhatsApp (side by side on a laptop, on its own on a phone), with the box
// to answer when WhatsApp allows it. The same screen on the admin pages (/admin/whatsapp) and in the app (Customers'
// WhatsApp tab, components/todo/WhatsAppApp.tsx). It keeps itself fresh while it's on screen.

const API = "/api/whatsapp-chats";

const CAME: Record<Came, string> = {
  form: "Lead form",
  ad: "WhatsApp ad",
  website: "Website button",
  direct: "Wrote in",
};

type Filter = "talking" | "waiting";

// ---- times: Ghana's (GMT), as on the rest of the admin pages ------------------------------------------------------

const utcDay = (iso: string) => new Date(iso).toISOString().slice(0, 10);
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The list's time: "14:05" today, "Yesterday", "Mon" this week, else "14 Dec". */
function listWhen(iso: string, nowIso: string): string {
  const day = utcDay(iso);
  const gap = daysBetween(day, utcDay(nowIso));
  if (gap <= 0) return clock(iso);
  if (gap === 1) return "Yesterday";
  if (gap < 7) return dayLabel(day, true).slice(0, 3);
  return dayLabel(day, true).slice(4);
}

/** A day's line in a chat: "Today", "Yesterday", "Monday 14 December". */
function dayLine(day: string, nowIso: string): string {
  const gap = daysBetween(day, utcDay(nowIso));
  return gap <= 0 ? "Today" : gap === 1 ? "Yesterday" : dayLabel(day);
}

/** "14:05" today, else "16 Dec, 14:05". */
function whenShort(iso: string, nowIso: string): string {
  return utcDay(iso) === utcDay(nowIso) ? clock(iso) : `${dayLabel(utcDay(iso), true).slice(4)}, ${clock(iso)}`;
}

// ---- what this device has seen (a new message is marked until its chat is opened here) ----------------------------

const SEEN_KEY = "lexington-whatsapp-seen";
const seenListeners = new Set<() => void>();
const seenRaw = () => {
  try {
    return localStorage.getItem(SEEN_KEY) ?? "{}";
  } catch {
    return "{}";
  }
};
const parseSeen = (raw: string): Record<string, string> => {
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
};
function subscribeSeen(listener: () => void) {
  seenListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    seenListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
function markSeen(id: string, at: string) {
  const seen = parseSeen(seenRaw());
  if (seen[id] && seen[id] >= at) return;
  seen[id] = at;
  // The newest 400 are plenty.
  const kept = Object.fromEntries(Object.entries(seen).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 400));
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(kept));
  } catch {
    /* private mode: the marks just come back */
  }
  for (const listener of seenListeners) listener();
}

// ---- small pieces ------------------------------------------------------------------------------------------------

const HUES = ["var(--navy, #3e596c)", "var(--sage, #67735f)", "var(--clay, #8b4a34)", "var(--brass, #b08d57)", "var(--sky, #6f93ac)"];
function hueOf(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

function initials(name: string): string {
  if (/^\+?\d/.test(name)) return "";
  const words = name
    .replace(/[^\p{L}\s'-]/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return /^\p{Lu}{2,3}$/u.test(words[0]) ? words[0].slice(0, 2) : words[0][0].toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function Avatar({ row }: { row: ChatRow }) {
  const letters = initials(row.name);
  return (
    <span className={s.avatar} style={{ "--hue": hueOf(row.id) } as CSSProperties} aria-hidden="true">
      {letters || (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="8.5" r="3.6" />
          <path d="M5 20c.8-3.8 3.6-5.8 7-5.8s6.2 2 7 5.8" />
        </svg>
      )}
    </span>
  );
}

/** Their words with the web addresses as links. */
function withLinks(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\bhttps?:\/\/[^\s<>"]+/gi;
  let from = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const url = m[0].replace(/[).,!?;:'"]+$/, "");
    if (m.index > from) out.push(text.slice(from, m.index));
    out.push(
      <a key={m.index} href={url} target="_blank" rel="noopener noreferrer">
        {url.replace(/^https?:\/\/(www\.)?/, "")}
      </a>
    );
    from = m.index + url.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** Which scrolls: the chat's own box on a laptop, the page on a phone. */
const ownBox = (box: HTMLElement) => getComputedStyle(box).overflowY !== "visible";
/** To the newest message (not while the chat is out of sight: the app keeps a part open behind another one). */
function toEnd(box: HTMLElement | null) {
  if (!box?.getClientRects().length) return;
  if (ownBox(box)) box.scrollTop = box.scrollHeight;
  else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
}

const plainClick = (e: MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);
/** Who took a chat over, as the one reading sees it: a login of the app by its name, the office as "You" (or "The office"). */
const takenBy = (by: string | null, office: boolean) => by ?? (office ? "You" : "The office");
/** Side by side (from 1024 px wide: the app's bar is a rail down the left from there, components/todo/Todo.module.css). */
const isWide = () => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;

// ---- the screen ----------------------------------------------------------------------------------------------------

export interface WhatsAppChatsProps {
  initialList: ChatListData | null;
  /** The chat the address asked for (?chat=). */
  initialChat?: ChatPageData | null;
  /** The page's own address: "/admin/whatsapp", or the app's "/todo/whatsapp". */
  base: string;
  /** The office (its messages show as "You"); a login of the app with Customers sees them as "Office". */
  office: boolean;
  /** A prospect's page is this followed by their id; in the app onProspect opens it in place. */
  prospectBase: string;
  onProspect?: (leadId: string) => void;
  /** Whether it is on screen (the app keeps its parts open while another is shown). */
  active?: boolean;
  /** The list came with the page just now, so it isn't asked for again at once (the app's copy kept on the phone isn't). */
  fresh?: boolean;
  /** The address of what's shown, for the app's bar to come back to. */
  onPath?: (path: string) => void;
  /** Each time the list is read (the app's header counts). */
  onList?: (list: ChatListData) => void;
  /** No signal, or signed out (the app says so in its banners). */
  onStatus?: (status: { offline: boolean; signedOut: boolean }) => void;
  /** A chat asked for from outside (a prospect's page in the app). */
  ask?: { id: string | null; at: number } | null;
  /** Read everything again now (the app's ☰ Refresh). */
  refreshAsk?: number;
}

export function WhatsAppChats({
  initialList,
  initialChat,
  base,
  office,
  prospectBase,
  onProspect,
  active = true,
  fresh,
  onPath,
  onList,
  onStatus,
  ask,
  refreshAsk,
}: WhatsAppChatsProps) {
  const [list, setList] = useState<ChatListData | null>(initialList);
  const [pages, setPages] = useState<Record<string, ChatPageData>>(() => (initialChat ? { [initialChat.row.id]: initialChat } : {}));
  const [openId, setOpenId] = useState<string | null>(initialChat?.row.id ?? null);
  const [filter, setFilter] = useState<Filter>(initialChat && !initialChat.row.replied ? "waiting" : "talking");
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState<string | null>(null);
  const openRef = useRef(openId);
  // Opened from the list on this page (the back button then goes back in the history), or straight from an address.
  const fromList = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const hooks = useRef({ onPath, onList, onStatus });
  useEffect(() => {
    hooks.current = { onPath, onList, onStatus };
  }, [onPath, onList, onStatus]);

  const seenText = useSyncExternalStore(subscribeSeen, seenRaw, () => "");
  const seen = useMemo(() => (seenText ? parseSeen(seenText) : null), [seenText]);

  const get = useCallback(async (url: string): Promise<Response | null> => {
    let response: Response;
    try {
      response = await fetch(url, { cache: "no-store" });
    } catch {
      hooks.current.onStatus?.({ offline: true, signedOut: false });
      return null;
    }
    if (response.status === 401 || response.status === 403) {
      hooks.current.onStatus?.({ offline: false, signedOut: true });
      return null;
    }
    hooks.current.onStatus?.({ offline: false, signedOut: false });
    return response;
  }, []);

  // An answer that started before the newest one shown is old news (a message sent meanwhile).
  const newest = useRef({ list: 0, page: 0 });
  const readList = useCallback(async () => {
    const started = Date.now();
    const response = await get(API);
    if (!response?.ok) return;
    const next = (await response.json()) as ChatListData;
    if (started < newest.current.list) return;
    newest.current.list = started;
    setList(next);
    hooks.current.onList?.(next);
  }, [get]);

  const readChat = useCallback(
    async (id: string) => {
      const started = Date.now();
      const response = await get(`${API}?id=${encodeURIComponent(id)}`);
      if (!response) return;
      if (response.status === 404 || response.status === 400) {
        setMissing(id);
        return;
      }
      if (!response.ok) return;
      const next = (await response.json()) as ChatPageData;
      if (started < newest.current.page) return;
      newest.current.page = started;
      setPages((all) => ({ ...all, [id]: next }));
    },
    [get]
  );

  // What's on screen, read again: on a laptop the list and the open chat, on a phone the one showing.
  const refresh = useCallback(async () => {
    const id = openRef.current;
    await Promise.all([!id || isWide() ? readList() : null, id ? readChat(id) : null]);
  }, [readList, readChat]);

  const pathFor = useCallback((id: string | null) => (id ? `${base}?chat=${encodeURIComponent(id)}` : base), [base]);

  // On a phone the list comes back where it was left.
  const listScroll = useRef(0);
  const restoreList = useRef<number | null>(null);

  const show = useCallback(
    (id: string | null, push: boolean) => {
      if (!isWide() && id && !openRef.current) listScroll.current = window.scrollY;
      if (!isWide() && !id && openRef.current) restoreList.current = listScroll.current;
      openRef.current = id;
      setOpenId(id);
      setMissing(null);
      if (push) window.history.pushState(null, "", pathFor(id));
      hooks.current.onPath?.(pathFor(id));
      if (id) void readChat(id);
      else void readList();
    },
    [pathFor, readChat, readList]
  );

  // The browser's (or phone's) back button: the chat the address names, or the list.
  useEffect(() => {
    const onPop = () => {
      if (window.location.pathname.replace(/\/+$/, "") !== base) return;
      const id = new URLSearchParams(window.location.search).get("chat");
      fromList.current = false;
      show(id || null, false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [base, show]);

  // A chat asked for from outside (a prospect's page in the app): no new history entry, the app made it.
  const lastAsk = useRef(0);
  useEffect(() => {
    if (!ask || ask.at === lastAsk.current) return;
    lastAsk.current = ask.at;
    fromList.current = false;
    show(ask.id, false);
  }, [ask, show]);

  // Fresh while on screen: now (unless the page just brought it), then every half minute while it's being used.
  const skipFirst = useRef(fresh ?? Boolean(initialList));
  useEffect(() => {
    if (!active) return;
    if (skipFirst.current) skipFirst.current = false;
    else void refresh();
    return startPolling(refresh, 30_000, 120_000);
  }, [active, refresh]);

  const lastRefreshAsk = useRef(refreshAsk);
  useEffect(() => {
    if (refreshAsk === lastRefreshAsk.current) return;
    lastRefreshAsk.current = refreshAsk;
    void refresh();
  }, [refreshAsk, refresh]);

  // On a laptop the two sit side by side and fill the screen below the page's top.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || !active) return;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.setProperty("--wa-h", `${Math.max(460, Math.round(window.innerHeight - top - 24))}px`);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [active]);

  useLayoutEffect(() => {
    if (openId || restoreList.current === null) return;
    window.scrollTo({ top: restoreList.current, behavior: "instant" });
    restoreList.current = null;
  }, [openId]);

  const page = openId ? pages[openId] : undefined;

  // An open chat on screen has been seen on this device.
  useEffect(() => {
    if (!active || !page?.row.lastTheirsAt || document.visibilityState !== "visible") return;
    markSeen(page.row.id, page.row.lastTheirsAt);
  }, [active, page?.row.id, page?.row.lastTheirsAt]);

  const rows = useMemo(() => list?.rows ?? [], [list]);
  // Waiting for the team first: handed over by Kweku, or an answer in a chat the team took over (16 Dec 2026).
  const talking = useMemo(() => {
    const waits = (r: ChatRow) => Number(Boolean(r.needsYou || r.wroteBack));
    return rows.filter((r) => r.replied).sort((a, b) => waits(b) - waits(a));
  }, [rows]);
  const waiting = useMemo(() => rows.filter((r) => !r.replied), [rows]);
  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  const shown = q
    ? rows.filter((r) => r.name.toLowerCase().includes(q) || (qDigits.length >= 3 && r.digits.includes(qDigits)))
    : filter === "talking"
      ? talking
      : waiting;
  const nowIso = list?.now ?? page?.now ?? new Date(0).toISOString();
  const unread = (r: ChatRow) => Boolean(seen && r.lastTheirsAt && (!seen[r.id] || seen[r.id] < r.lastTheirsAt) && r.id !== openId);

  const back = () => {
    if (fromList.current) {
      fromList.current = false;
      window.history.back();
    } else show(null, true);
  };

  return (
    <div ref={rootRef} className={s.chats} data-open={openId ? "chat" : "list"}>
      <section className={s.listPane} aria-label="Chats">
        <div className={s.listHead}>
          <p className={s.kweku}>
            <span className={`${s.kwekuDot} ${list && list.kweku !== "on" ? s.kwekuOff : ""}`} aria-hidden="true" />
            {!list
              ? "Reading the chats…"
              : list.kweku === "on"
                ? "Kweku is on: every new message gets an answer straight away."
                : list.kweku === "paused"
                  ? "Kweku is paused on the Connect page: nobody gets an answer until you or the team write."
                  : "Kweku is switched off: nobody gets an answer until you or the team write."}
          </p>
          <div className={s.filters} role="group" aria-label="Which chats">
            <button type="button" className={s.filter} aria-pressed={!q && filter === "talking"} onClick={() => (setQuery(""), setFilter("talking"))}>
              Talking <span className={s.count}>{talking.length}</span>
            </button>
            <button type="button" className={s.filter} aria-pressed={!q && filter === "waiting"} onClick={() => (setQuery(""), setFilter("waiting"))}>
              No answer yet <span className={s.count}>{waiting.length}</span>
            </button>
          </div>
          <label className={s.srOnly} htmlFor="wa-search">
            Search the chats
          </label>
          <input
            id="wa-search"
            className={s.search}
            type="search"
            placeholder="Search a name or number"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
          />
        </div>
        {list && (
          <ul className={s.rows}>
            {shown.map((row) => (
              <li key={row.id}>
                <a
                  href={pathFor(row.id)}
                  className={`${s.row} ${unread(row) ? s.unread : ""}`}
                  aria-current={row.id === openId ? "true" : undefined}
                  onClick={(e) => {
                    if (!plainClick(e)) return;
                    e.preventDefault();
                    fromList.current = true;
                    show(row.id, true);
                  }}
                >
                  <Avatar row={row} />
                  <span className={s.rowMain}>
                    <span className={s.rowTop}>
                      <span className={s.rowName}>{row.name}</span>
                      {row.last && <time className={s.rowTime}>{listWhen(row.last.at, nowIso)}</time>}
                    </span>
                    {row.last && (
                      <span className={s.rowLine}>
                        {row.last.from !== "them" && <span className={s.rowWho}>{row.last.from === "agent" ? "Kweku" : office ? "You" : "Office"}: </span>}
                        {row.last.text}
                      </span>
                    )}
                    <span className={s.chips}>
                      {row.needsYou && <span className={`${s.chip} ${s.chipNeeds}`}>Needs you</span>}
                      {row.wroteBack && <span className={`${s.chip} ${s.chipNeeds}`}>Wrote back</span>}
                      {row.takenOver && !row.wroteBack && <span className={`${s.chip} ${s.chipMuted}`}>{takenBy(row.takenOver.by, office)} took over</span>}
                      {row.visit && <span className={`${s.chip} ${s.chipVisit}`}>{row.visit}</span>}
                      {row.closed && <span className={`${s.chip} ${s.chipMuted}`}>{row.closed.startsWith("Selling") ? "Seller" : "Stopped"}</span>}
                      <span className={`${s.chip} ${s.chipMuted}`}>{CAME[row.came]}</span>
                    </span>
                  </span>
                  {unread(row) ? <span className={s.dot} aria-label="New message" /> : <span />}
                </a>
              </li>
            ))}
          </ul>
        )}
        {list && !shown.length && (
          <p className={s.empty}>
            {q
              ? `No chat matches “${query.trim()}”.`
              : filter === "talking"
                ? "Nobody has written back yet. When someone does, their chat shows here."
                : "Everyone we wrote to has answered."}
          </p>
        )}
      </section>

      <section className={s.chatPane} aria-label="Chat">
        {openId && page ? (
          <Conversation
            key={page.row.id}
            page={page}
            office={office}
            prospectBase={prospectBase}
            onProspect={onProspect}
            onBack={back}
            onSent={(next, answering) => {
              if (next) setPages((all) => ({ ...all, [next.row.id]: next }));
              newest.current.page = Date.now();
              void readList();
              // Handed back to Kweku with their words waiting: its answer shows here within seconds.
              if (answering && next) {
                for (const ms of [4_000, 10_000, 20_000, 40_000]) {
                  setTimeout(() => {
                    if (openRef.current === next.row.id) void refresh();
                  }, ms);
                }
              }
            }}
          />
        ) : openId && missing === openId ? (
          <div className={s.pick}>
            <p>That chat is no longer here.</p>
            <button type="button" className={s.action} onClick={() => show(null, true)}>
              All chats
            </button>
          </div>
        ) : openId ? (
          <p className={s.pick}>Opening the chat…</p>
        ) : (
          <p className={s.pick}>Pick a chat on the left to read it.</p>
        )}
      </section>
    </div>
  );
}

// ---- one chat ------------------------------------------------------------------------------------------------------

function Conversation({
  page,
  office,
  prospectBase,
  onProspect,
  onBack,
  onSent,
}: {
  page: ChatPageData;
  office: boolean;
  prospectBase: string;
  onProspect?: (leadId: string) => void;
  onBack: () => void;
  /** After a message went, or the chat was handed back to Kweku (`answering`: what waited gets its answer now). */
  onSent: (page: ChatPageData | null, answering?: boolean) => void;
}) {
  const { row } = page;
  const scroller = useRef<HTMLDivElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const nearEnd = useRef(true);

  // A chat opens at its newest message, and stays there while it's read there: when a message comes, the box takes its
  // height on a laptop, or a home's card picture arrives.
  useLayoutEffect(() => {
    toEnd(scroller.current);
    nearEnd.current = true;
    // The app puts a part back where it was left just after this (components/todo/SiteApp.tsx): once more after that.
    const again = requestAnimationFrame(() => {
      nearEnd.current = true;
      toEnd(scroller.current);
    });
    return () => cancelAnimationFrame(again);
  }, []);
  const count = page.messages.length;
  useLayoutEffect(() => {
    if (nearEnd.current) toEnd(scroller.current);
  }, [count]);
  useEffect(() => {
    const box = scroller.current;
    const note = () => {
      if (box && ownBox(box)) nearEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
      else nearEnd.current = document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 260;
    };
    const keep = new ResizeObserver(() => {
      if (nearEnd.current) toEnd(box);
    });
    if (box) keep.observe(box);
    if (thread.current) keep.observe(thread.current);
    box?.addEventListener("scroll", note, { passive: true });
    window.addEventListener("scroll", note, { passive: true });
    return () => {
      keep.disconnect();
      box?.removeEventListener("scroll", note);
      window.removeEventListener("scroll", note);
    };
  }, []);

  // The messages by day, each run of one side's messages named once.
  const items: ReactNode[] = [];
  let lastDay = "";
  let lastWho = "";
  for (const m of page.messages) {
    const day = utcDay(m.at);
    if (day !== lastDay) {
      items.push(
        <p key={`d-${day}`} className={s.day}>
          {dayLine(day, page.now)}
        </p>
      );
      lastDay = day;
      lastWho = "";
    }
    const who = m.from === "them" ? "them" : m.from === "agent" ? "Kweku" : m.by || (office ? "You" : "Office");
    items.push(<Message key={m.key} m={m} who={who === lastWho || who === "them" ? null : who} />);
    lastWho = who;
  }

  const ad = row.came === "ad" && page.adHeadline ? `: “${page.adHeadline}”` : "";
  const why = page.quiet?.wrote ? `${page.quiet.wrote.by ?? (office ? "you" : "the office")} wrote in this chat` : page.quiet?.why;
  const quiet = !page.quiet
    ? null
    : page.quiet.taken
      ? `${takenBy(page.quiet.wrote?.by ?? null, office)} took over this chat: Kweku stays out of it until it's handed back.`
      : page.quiet.until
        ? `Kweku is staying out of this chat until ${whenShort(page.quiet.until, page.now)}: ${why}.`
        : `Kweku won't answer here: ${why}.`;

  return (
    <>
      <header className={s.chatHead}>
        <button type="button" className={s.back} onClick={onBack} aria-label="Back to all chats">
          ‹ Chats
        </button>
        <div className={s.chatWho}>
          <h2 className={s.chatName}>{row.name}</h2>
          <p className={s.chatSub}>
            {row.name !== row.number && (
              <>
                <a href={`tel:+${row.digits}`}>{row.number}</a> ·{" "}
              </>
            )}
            {CAME[row.came]}
            {ad}
          </p>
        </div>
        <div className={s.headActions}>
          <a className={`${s.action} ${s.callWide}`} href={`tel:+${row.digits}`}>
            Call
          </a>
          {row.leadId && (
            <Link
              className={s.action}
              href={`${prospectBase}${encodeURIComponent(row.leadId)}`}
              onClick={(e) => {
                if (!onProspect || !plainClick(e)) return;
                e.preventDefault();
                onProspect(row.leadId as string);
              }}
            >
              Prospect page
            </Link>
          )}
        </div>
      </header>
      {(row.needsYou || row.wroteBack || row.visit || quiet) && (
        <div className={s.notes}>
          {row.needsYou && <p className={s.noteNeeds}>{row.needsYou}.</p>}
          {row.wroteBack && <p className={s.noteBack}>They wrote back: answer them, or hand the chat back to Kweku.</p>}
          {row.visit && <p className={s.noteVisit}>{row.visit} is booked.</p>}
          {quiet && (page.quiet?.handBack ? <HandBack page={page} text={quiet} onBack={onSent} /> : <p className={s.noteQuiet}>{quiet}</p>)}
        </div>
      )}
      <div ref={scroller} className={s.messages}>
        <div ref={thread} className={s.thread}>
          {items.length ? items : <p className={s.pick}>No messages kept in this chat.</p>}
          {page.writing && <p className={s.writing}>Kweku is writing…</p>}
        </div>
      </div>
      {page.open ? (
        <Composer page={page} onSent={onSent} />
      ) : (
        <div className={s.closed}>
          <p>
            {row.lastTheirsAt
              ? `They last wrote ${whenShort(row.lastTheirsAt, page.now)} GMT. WhatsApp lets The Lexington's number write only within 24 hours of their last message: answer when they write again, or call them.`
              : "They haven't written back yet. WhatsApp lets The Lexington's number write only after they do; Kweku answers as soon as they write."}
          </p>
          <a className={s.action} href={`tel:+${row.digits}`}>
            Call {row.number}
          </a>
        </div>
      )}
    </>
  );
}

function Message({ m, who }: { m: ShownMessage; who: string | null }) {
  const ours = m.from !== "them";
  return (
    <div className={`${s.msg} ${ours ? s.ours : s.theirs}`}>
      {who && <span className={s.who}>{m.template ? `${who} · the first message after their lead form` : who}</span>}
      <div className={m.image ? `${s.bubble} ${s.withPicture}` : s.bubble}>
        {m.image && (
          <a className={s.picture} href={m.image} target="_blank" rel="noopener noreferrer">
            {/* The picture that went at the top of the message, as WhatsApp shows it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={m.image} alt="The picture of the building sent with it (illustrative render)" loading="lazy" width={320} height={168} />
          </a>
        )}
        {m.media ? <span className={s.media}>{m.media}</span> : withLinks(m.text)}
        <time className={s.stamp} dateTime={m.at}>
          {clock(m.at)}
        </time>
      </div>
      {m.cards.length > 0 && (
        <div className={s.cards}>
          {m.cards.map((unit) => (
            <a key={unit} className={s.card} href={`/api/unit-card/${encodeURIComponent(unit)}`} target="_blank" rel="noopener noreferrer">
              {/* The card as the website draws it now (its price and status today), as sent in the chat. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/unit-card/${encodeURIComponent(unit)}`} alt={`The ${unit} card`} loading="lazy" width={92} height={115} />
              {unit}
            </a>
          ))}
        </div>
      )}
      {m.link && (
        <a className={s.listLink} href={m.link} target="_blank" rel="noopener noreferrer">
          The list of available homes
        </a>
      )}
    </div>
  );
}

/**
 * "Hand back to Kweku" (Niko, 16 Dec 2026: "put a button so the agent takes up the conversation again"), beside the note
 * that says who has the chat: Kweku answers there again, and what waits for an answer gets it at once.
 */
function HandBack({ page, text, onBack }: { page: ChatPageData; text: string; onBack: (page: ChatPageData | null, answering?: boolean) => void }) {
  const toast = useToast();
  const id = page.row.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handBack = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, handBack: true }) });
      const data = (await response.json().catch(() => ({}))) as { page?: ChatPageData | null; answering?: boolean; error?: string };
      if (!response.ok) throw new Error(data.error || "That didn't work. Try again.");
      onBack(data.page ?? null, Boolean(data.answering));
      toast.show(data.answering ? "Kweku has the chat again and is answering their last message." : "Kweku has the chat again: it answers their next message.");
    } catch (e) {
      setError(e instanceof TypeError ? "No signal: try again when you have data." : e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={s.handBack}>
      <p className={s.noteQuiet}>{text}</p>
      <button type="button" className={`${s.action} ${s.handBackButton}`} onClick={() => void handBack()} disabled={busy}>
        {busy ? "Handing back…" : "Hand back to Kweku"}
      </button>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// What was typed and not sent, per chat, while the page is open.
const drafts = new Map<string, string>();

function Composer({ page, onSent }: { page: ChatPageData; onSent: (page: ChatPageData | null) => void }) {
  const toast = useToast();
  const id = page.row.id;
  const [text, setText] = useState(() => drafts.get(id) ?? "");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);

  // The box grows with what's typed (up to its limit).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError("");
    try {
      const response = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, text: body }) });
      const data = (await response.json().catch(() => ({}))) as { page?: ChatPageData | null; error?: string };
      if (!response.ok) throw new Error(data.error || "That didn't send. Try again.");
      drafts.delete(id);
      setText("");
      onSent(data.page ?? null);
      toast.show("Sent on WhatsApp. Kweku stays out of this chat until you hand it back.");
    } catch (e) {
      setError(e instanceof TypeError ? "No signal: it didn't send. Try again when you have data." : e instanceof Error ? e.message : "That didn't send. Try again.");
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // On a laptop Enter sends and Shift+Enter starts a new line; a phone's Enter is a new line.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <form
      className={s.composer}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className={s.composeRow}>
        <label className={s.srOnly} htmlFor={`wa-text-${id}`}>
          Message to {page.row.name}
        </label>
        <textarea
          ref={box}
          id={`wa-text-${id}`}
          rows={1}
          maxLength={4000}
          placeholder="Write a message"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            drafts.set(id, e.target.value);
          }}
          onKeyDown={onKey}
        />
        <button type="submit" className={`${crm.btnPrimary} ${s.sendButton}`} disabled={sending || !text.trim()}>
          {sending ? "Sending…" : "Send"}
        </button>
      </div>
      {error && (
        <p className={s.error} role="alert">
          {error}
        </p>
      )}
      <p className={s.hint}>
        From The Lexington&apos;s number. Kweku then stays out of this chat until you hand it back.
        {page.until && <> You can write until {whenShort(page.until, page.now)} GMT.</>}
      </p>
    </form>
  );
}
