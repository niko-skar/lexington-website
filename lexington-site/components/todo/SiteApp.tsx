"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import type { AlertsData } from "@/lib/alerts/shared";
import type { AnalysisData } from "@/lib/analysis/shared";
import type { BuyersData } from "@/lib/buyers/shared";
import type { CashflowPage } from "@/lib/cashflow/server";
import type { FilingsPage } from "@/lib/filings/server";
import type { MarketData } from "@/lib/market/shared";
import type { SupplierTax } from "@/lib/filings/shared";
import type { ConcreteData } from "@/lib/concrete/shared";
import type { BankAccountLine, Expense, FromBank } from "@/lib/expenses/shared";
import type { SteelData } from "@/lib/expenses/steel";
import type { OrdersPage } from "@/lib/orders/shared";
import type { VisitsData } from "@/lib/siteVisits/shared";
import type { SpendingData } from "@/lib/spending/shared";
import type { OpenBill, SuppliersPage } from "@/lib/suppliers/shared";
import type { BookLists } from "@/lib/quickbooks/books";
import { opensRollcall } from "@/lib/rollcall/shared";
import type { OpenArrival } from "@/lib/store/deliveries";
import type { StoreData, StoreItem } from "@/lib/store/shared";
import type { CrmView } from "@/components/crm/CrmHost";
import {
  CUSTOMER_SECTIONS,
  FINANCE_SECTIONS,
  isCustomers,
  isFinance,
  PAGE_SECTIONS,
  prospectHref,
  prospectOfPath,
  sectionHref,
  type CustomerSection,
  type FinanceSection,
  type PageSection,
  type TodoList,
  type TodoMe,
  type TodoTask,
} from "@/lib/todo/shared";
import { send, startPolling } from "./api";
import type { AsBuiltData } from "./AsBuiltPart";
import type { UpdatesData } from "./UpdatesPart";
import { Dashboard, type FirstHome } from "./Dashboard";
import type { ExpensePrefill } from "./ExpenseForm";
import type { ProspectsData } from "./ProspectsApp";
import type { WhatsAppData } from "./WhatsAppApp";
import { usePhoneAlerts } from "./PhoneAlerts";
import { keepLoadedFiles, SAVED_AT, savedFigures, usePhoneCopyNews } from "./phoneCopy";
import { PartBoundary } from "./PartBoundary";
import { onUploads, resumeUploads, waitingUploads } from "./photoQueue";
import { rollcallTabOf, type RollcallTab } from "./rollcallTab";
import { appClass, CustomerTabs, FinanceTabs, SiteNav, type NavItem, type View } from "./SiteChrome";
import type { BillPayment, BillPrefill } from "./SuppliersApp";
import styles from "./Todo.module.css";
import { useSheetGestures } from "./useSheetGestures";
import { keptAwake } from "./wakeLock";

// Each part's code is fetched when it is first needed, not all at once when the app opens (18 Nov 2026, Niko: "The app
// takes forever to load on my phone": the phone used to download and start every part's code, about 1.3 MB, before the
// home page could show). A page that opens on a part brings that part's code with it; the others' code follows quietly
// once the first part is on screen (PART_CODE below), so the first tap on them is quick too.
const AlertsApp = dynamic(() => import("./AlertsApp").then((m) => m.AlertsApp), { loading: () => <Opening /> });
const AnalysisApp = dynamic(() => import("./AnalysisApp").then((m) => m.AnalysisApp), { loading: () => <Opening /> });
const BuyersApp = dynamic(() => import("./BuyersApp").then((m) => m.BuyersApp), { loading: () => <Opening /> });
const CashflowApp = dynamic(() => import("./CashflowApp").then((m) => m.CashflowApp), { loading: () => <Opening /> });
const ConcreteApp = dynamic(() => import("./ConcreteApp").then((m) => m.ConcreteApp), { loading: () => <Opening /> });
const ExpensesApp = dynamic(() => import("./ExpensesApp").then((m) => m.ExpensesApp), { loading: () => <Opening /> });
const FilingsApp = dynamic(() => import("./FilingsApp").then((m) => m.FilingsApp), { loading: () => <Opening /> });
const MarketApp = dynamic(() => import("./MarketApp").then((m) => m.MarketApp), { loading: () => <Opening /> });
const OrdersApp = dynamic(() => import("./OrdersApp").then((m) => m.OrdersApp), { loading: () => <Opening /> });
const ProspectsApp = dynamic(() => import("./ProspectsApp").then((m) => m.ProspectsApp), { loading: () => <Opening /> });
const RollcallPart = dynamic(() => import("./RollcallPart").then((m) => m.RollcallPart), { loading: () => <Opening /> });
const SpendingApp = dynamic(() => import("./SpendingApp").then((m) => m.SpendingApp), { loading: () => <Opening /> });
const SteelApp = dynamic(() => import("./SteelApp").then((m) => m.SteelApp), { loading: () => <Opening /> });
const StoreApp = dynamic(() => import("./StoreApp").then((m) => m.StoreApp), { loading: () => <Opening /> });
const SuppliersApp = dynamic(() => import("./SuppliersApp").then((m) => m.SuppliersApp), { loading: () => <Opening /> });
const TodoApp = dynamic(() => import("./TodoApp").then((m) => m.TodoApp), { loading: () => <Opening /> });
const VisitsApp = dynamic(() => import("./VisitsApp").then((m) => m.VisitsApp), { loading: () => <Opening /> });
const WhatsAppApp = dynamic(() => import("./WhatsAppApp").then((m) => m.WhatsAppApp), { loading: () => <Opening /> });
// The as-built record's screen is big (the plan, its panels): fetched only when the office opens that part. Site updates
// (the website's progress reporter) too: the office only, now and then.
const AsBuiltPart = dynamic(() => import("./AsBuiltPart").then((m) => m.AsBuiltPart), { loading: () => null });
const UpdatesPart = dynamic(() => import("./UpdatesPart").then((m) => m.UpdatesPart), { loading: () => null });

/** While a part's code is still coming (only on a first tap before it arrived quietly). */
function Opening() {
  return <p className={styles.loading}>Loading…</p>;
}

/** Each part's code, fetched quietly after the first part is on screen (the same files the parts above open with). */
const PART_CODE: Partial<Record<View, () => Promise<unknown>>> = {
  todo: () => import("./TodoApp"),
  store: () => import("./StoreApp"),
  expenses: () => import("./ExpensesApp"),
  alerts: () => import("./AlertsApp"),
  concrete: () => import("./ConcreteApp"),
  buyers: () => import("./BuyersApp"),
  steel: () => import("./SteelApp"),
  suppliers: () => import("./SuppliersApp"),
  spending: () => import("./SpendingApp"),
  orders: () => import("./OrdersApp"),
  cashflow: () => import("./CashflowApp"),
  analysis: () => import("./AnalysisApp"),
  filings: () => import("./FilingsApp"),
  market: () => import("./MarketApp"),
  visits: () => import("./VisitsApp"),
  prospects: () => import("./ProspectsApp"),
  whatsapp: () => import("./WhatsAppApp"),
  rollcall: () => import("./RollcallPart"),
};
/** Parts read only when they're opened (not quietly after the app opens): the as-built record is big; Site updates is rare. */
const ON_OPENING: readonly PageSection[] = ["asbuilt", "updates"];

// The whole site app in one page, so moving between To-do, Store and Expenses is instant (Niko,
// 23 Oct 2026: "its too slow, clicking between things is laggy"). Each part loads once and stays
// loaded; only the part on screen keeps itself fresh. The others are fetched quietly a moment
// after the app opens, so the first tap on them is instant too. The address bar follows along.

export type { StoreData };
export type ExpensesData = { expenses: Expense[]; items: StoreItem[]; arrivals?: OpenArrival[]; pending?: FromBank[]; accounts?: BankAccountLine[]; books?: BookLists; bills?: OpenBill[]; vendors?: string[]; tax?: SupplierTax | null };
export type SiteData = {
  todo?: TodoTask[];
  store?: StoreData;
  expenses?: ExpensesData;
  alerts?: AlertsData;
  concrete?: ConcreteData;
  buyers?: BuyersData;
  steel?: SteelData;
  suppliers?: SuppliersPage;
  spending?: SpendingData;
  orders?: OrdersPage;
  cashflow?: CashflowPage;
  analysis?: AnalysisData;
  filings?: FilingsPage;
  market?: MarketData;
  asbuilt?: AsBuiltData;
  visits?: VisitsData;
  updates?: UpdatesData;
  prospects?: ProspectsData;
  whatsapp?: WhatsAppData;
};

// Since 30 Oct 2026 the app opens on its home page (/todo) and the to-do list is /todo/jobs.
const sectionFrom = (path: string): View | null =>
  path.startsWith("/todo/customers")
    ? "prospects"
    : path.startsWith("/todo/store")
    ? "store"
    : path.startsWith("/todo/expenses")
      ? "expenses"
      : path.startsWith("/todo/alerts")
        ? "alerts"
        : path.startsWith("/todo/concrete")
          ? "concrete"
          : path.startsWith("/todo/buyers")
            ? "buyers"
          : path.startsWith("/todo/steel")
            ? "steel"
          : path.startsWith("/todo/rollcall")
            ? "rollcall"
          : path.startsWith("/todo/suppliers")
            ? "suppliers"
          : path.startsWith("/todo/spending")
            ? "spending"
          : path.startsWith("/todo/orders")
            ? "orders"
          : path.startsWith("/todo/cashflow")
            ? "cashflow"
          : path.startsWith("/todo/analysis")
            ? "analysis"
          : path.startsWith("/todo/filings")
            ? "filings"
          : path.startsWith("/todo/market")
            ? "market"
          : path.startsWith("/todo/asbuilt")
            ? "asbuilt"
          : path.startsWith("/todo/visits")
            ? "visits"
          : path.startsWith("/todo/whatsapp")
            ? "whatsapp"
          : path.startsWith("/todo/updates")
            ? "updates"
          : path.startsWith("/todo/jobs")
          ? "todo"
          : path === "/todo" || path === "/todo/"
            ? "home"
            : null;
const hrefOf = (view: View) => (view === "home" ? "/todo" : view === "rollcall" ? "/todo/rollcall" : sectionHref(view));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each part's own answer, typed where it's used
type Get = (url: string) => Promise<any>;
const fromWebsite: Get = async (url) => {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
};
// A part's figures as this phone last had them (27 Nov 2026: public/todo-sw.js keeps each part's last answer), so a part
// opened with no signal still shows something; on screen, it asks the website itself straight away.
const fromPhone: Get = async (url) => {
  const kept = await savedFigures(url);
  if (kept === null) throw new Error("none kept");
  return kept;
};
/** Parts whose figures come from this phone's copy when there's no signal (not the as-built record or Site updates: they're changed in place, so only ever from the website). */
const keptOnPhone = (s: View): s is PageSection => (PAGE_SECTIONS as readonly string[]).includes(s) && !ON_OPENING.includes(s as PageSection);

async function load(section: PageSection, get: Get = fromWebsite): Promise<SiteData> {
  if (section === "todo") return { todo: (await get("/api/todo")).tasks };
  if (section === "store") return { store: await get("/api/store") };
  if (section === "alerts") return { alerts: await get("/api/alerts") };
  if (section === "concrete") return { concrete: await get("/api/concrete") };
  if (section === "buyers") return { buyers: await get("/api/buyers") };
  if (section === "steel") return { steel: await get("/api/steel") };
  if (section === "suppliers") return { suppliers: await get("/api/suppliers") };
  if (section === "spending") return { spending: await get("/api/spending") };
  if (section === "orders") return { orders: await get("/api/orders") };
  if (section === "cashflow") return { cashflow: await get("/api/cashflow") };
  if (section === "analysis") return { analysis: await get("/api/analysis") };
  if (section === "filings") return { filings: await get("/api/filings") };
  if (section === "market") return { market: await get("/api/market") };
  if (section === "asbuilt") return { asbuilt: await get("/api/asbuilt") };
  if (section === "visits") return { visits: await get("/api/site-visits") };
  if (section === "updates") return { updates: await get("/api/updates") };
  if (section === "prospects") return { prospects: { list: await get("/api/crm") } };
  if (section === "whatsapp") return { whatsapp: { list: await get("/api/whatsapp-chats") } };
  const [x, s] = await Promise.all([get("/api/expenses"), get("/api/store")]);
  return { expenses: { expenses: x.expenses, items: s.items, arrivals: s.arrivals, pending: x.pending, books: x.books, bills: x.bills, vendors: x.vendors } };
}

/* ---------- put it on the home screen ---------- */

type InstallPrompt = Event & { prompt: () => Promise<void> };
const never = () => () => {};
const useStandalone = () =>
  useSyncExternalStore(
    never,
    () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true,
    () => true
  );
const useIphone = () => useSyncExternalStore(never, () => /iphone|ipad|ipod/i.test(navigator.userAgent), () => false);
// A laptop or desktop (a mouse, not a phone): the app installs as a window of its own there, not on a home screen.
const useComputer = () => useSyncExternalStore(never, () => window.matchMedia("(pointer: fine)").matches && !/android|iphone|ipad|ipod/i.test(navigator.userAgent), () => false);
const useHintClosedBefore = () =>
  useSyncExternalStore(
    never,
    () => {
      try {
        return localStorage.getItem("todo-hint-closed") === "1";
      } catch {
        return false;
      }
    },
    () => true
  );

function InstallHint() {
  const standalone = useStandalone();
  const isIphone = useIphone();
  const computer = useComputer();
  const closedBefore = useHintClosedBefore();
  const [closedNow, setClosedNow] = useState(false);
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);

  // The helper that lets Android install it, and Android's own install offer.
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    navigator.serviceWorker?.register("/todo-sw.js", { scope: "/todo" }).catch(() => {});
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  // A computer's browser that can't install it (no install offer): no tip at all.
  if (standalone || closedBefore || closedNow || (computer && !prompt)) return null;
  const close = () => {
    setClosedNow(true);
    try {
      localStorage.setItem("todo-hint-closed", "1");
    } catch {
      /* private mode: the tip just comes back next time */
    }
  };
  return (
    <div className={styles.hint}>
      {prompt ? (
        <>
          <span>{computer ? "Install the app on this computer: it opens in its own window, with its own icon." : "Put the app on your home screen so it opens like an app."}</span>
          <button
            type="button"
            className={styles.hintButton}
            onClick={async () => {
              await prompt.prompt().catch(() => {});
              setPrompt(null);
            }}
          >
            Install the app
          </button>
        </>
      ) : isIphone ? (
        <span>
          Put it on your home screen: tap <b>Share</b> <span aria-hidden="true">⬆︎</span>, then <b>Add to Home Screen</b>. It then opens like an app.
        </span>
      ) : (
        <span>
          Put it on your home screen: in Chrome tap <b>⋮</b>, then <b>Add to Home screen</b> (or <b>Install app</b>).
        </span>
      )}
      <button type="button" className={styles.hintClose} onClick={close} aria-label="Close the tip">
        ✕
      </button>
    </div>
  );
}

/* ---------- the app ---------- */

export function SiteApp({
  me,
  section: first,
  initial,
  initialList,
  openAlert,
  openJob,
  openEntry,
  openTruck,
  openDebit,
  openFiling,
  seenAlert,
  startedOffline,
  firstHome,
}: {
  me: TodoMe;
  section: View;
  initial: SiteData;
  /** Opened on the home page: its figures come with the page (app/todo/page.tsx). */
  firstHome?: FirstHome;
  initialList?: TodoList;
  /** Opened from a phone alert: the alert to show. */
  openAlert?: string;
  /** Opened from a phone alert about a job: the job to show. */
  openJob?: string;
  /** Opened from a bank text's phone alert: the money in to show in the form. */
  openEntry?: string;
  /** Opened from a phone alert about a concrete truck: the truck to show. */
  openTruck?: string;
  /** Opened from a bank debit's phone alert: the debit to complete. */
  openDebit?: string;
  /** Opened from a Tax & filings phone alert: the return or set-up task to show. */
  openFiling?: string;
  /** ...and (the office) the alert it came with, which has now been seen. */
  seenAlert?: string;
  startedOffline: boolean;
}) {
  const [section, setSection] = useState<View>(first);
  const [opened, setOpened] = useState<View[]>([first]);
  const [data, setData] = useState<SiteData>(initial);
  // The same two for go(), which stays the same function while they change.
  const dataRef = useRef(data);
  const openedRef = useRef(opened);
  useEffect(() => {
    dataRef.current = data;
    openedRef.current = opened;
  }, [data, opened]);
  // The part the app opened on, from the copy kept on this phone: it asks the website for its figures straight away
  // instead of trusting the page's (27 Nov 2026, public/todo-sw.js).
  const isFresh = (s: View) => first === s && !SAVED_AT;
  // Roll call marks kept on this phone, not saved by the website yet (its page says so; the other parts say it here).
  const [rcWaiting, setRcWaiting] = useState({ n: 0, noSignal: false });
  const onRcWaiting = useCallback((n: number, noSignal: boolean) => setRcWaiting({ n, noSignal }), []);
  // A newer version of the app, or signed out: what the phone's copy says (components/todo/phoneCopy.ts).
  const isBusy = useCallback(() => waitingUploads() > 0 || keptAwake(), []);
  usePhoneCopyNews(isBusy);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    sw.addEventListener("controllerchange", keepLoadedFiles);
    return () => sw.removeEventListener("controllerchange", keepLoadedFiles);
  }, []);
  // The store's tab asked for (the home page's To buy tile, the back button to #buy; it reads #buy itself on opening).
  const [storeAsk, setStoreAsk] = useState<{ tab: "buy"; at: number } | null>(null);
  // The to-do's list asked for (the home page's To-do and My to-do tiles).
  const [listAsk, setListAsk] = useState<{ list: TodoList; at: number } | null>(null);
  const [unread, setUnread] = useState(() => initial.alerts?.unread ?? 0);
  const current = useRef(first);
  const scrollAt = useRef<Partial<Record<View, number>>>({});
  const hasAlerts = me.sections.includes("alerts");
  // "Pay" on a supplier's bill: the expense form, filled in for it.
  const [payAsk, setPayAsk] = useState<{ payment: BillPayment; at: number } | null>(null);
  // Finance's parts asked from each other (5 Nov 2026): "Pay it now" on an order (the expense form), "Make it a bill"
  // (the supplier's bill form) or a bill on the cash flow (the supplier's page), an order on the cash flow.
  const [orderPayAsk, setOrderPayAsk] = useState<{ prefill: ExpensePrefill; at: number } | null>(null);
  const [supplierAsk, setSupplierAsk] = useState<{ vendorId: string; bill?: BillPrefill; at: number } | null>(null);
  const [orderAsk, setOrderAsk] = useState<{ orderId: string; at: number } | null>(null);
  // The Finance item on the bar opens the part of it used last, and so does Customers.
  const lastFinance = useRef<FinanceSection>(isFinance(first) ? first : (FINANCE_SECTIONS.find((s) => me.sections.includes(s)) ?? "expenses"));
  const lastCustomers = useRef<CustomerSection>(isCustomers(first) ? first : (CUSTOMER_SECTIONS.find((s) => me.sections.includes(s)) ?? "prospects"));
  // The prospects' own address (a prospect's page, or the list at a tab), for coming back to it; and a prospect or the
  // list asked for from outside (the back button, a visit's Record, an alert).
  const prospectsPath = useRef("/todo/customers");
  const [prospectAsk, setProspectAsk] = useState<{ to: CrmView; at: number } | null>(null);
  const onProspectsPath = useCallback((path: string) => {
    prospectsPath.current = path;
  }, []);
  // The WhatsApp tab's own address (the list, or a chat), for coming back to it; and a chat asked for from outside (an
  // alert's "Open the chat").
  const chatsPath = useRef("/todo/whatsapp");
  const [chatAsk, setChatAsk] = useState<{ id: string | null; at: number } | null>(null);
  const onChatsPath = useCallback((path: string) => {
    chatsPath.current = path;
  }, []);
  // The roll call's tab asked for (the address's #week, the home page's Payday tile).
  const [rcAsk, setRcAsk] = useState<{ tab: RollcallTab; at: number } | null>(null);
  useEffect(() => {
    const tab = first === "rollcall" ? rollcallTabOf(window.location.hash) : null;
    if (!tab) return;
    const timer = setTimeout(() => setRcAsk({ tab, at: Date.now() }), 0);
    return () => clearTimeout(timer);
  }, [first]);
  // The address follows the roll call's tab while it's on screen.
  const onRcTab = useCallback((tab: RollcallTab) => {
    if (current.current === "rollcall") window.history.replaceState(null, "", `/todo/rollcall#${tab}`);
  }, []);
  // This phone's alerts, for whoever is signed in (the office's, or the foreman's new jobs).
  const phone = usePhoneAlerts(me);

  // Opened from a phone alert about a job: that alert has been seen (the badge goes down).
  useEffect(() => {
    if (!seenAlert || !hasAlerts) return;
    send<{ unread: number }>("/api/alerts", "POST", { read: [seenAlert] }).then(
      (result) => setUnread(result.unread),
      () => {}
    );
  }, [seenAlert, hasAlerts]);

  // The other parts, fetched quietly once the first one is on screen: the home page says when its figures are.
  const [firstShown, setFirstShown] = useState(first !== "home");
  const onHomeReady = useCallback(() => setFirstShown(true), []);
  useEffect(() => {
    if (!firstShown) return;
    let live = true;
    const timer = setTimeout(async () => {
      // Their code first (small files, one after another), then their figures.
      for (const s of [...PAGE_SECTIONS, "rollcall" as const]) {
        const code = PART_CODE[s];
        if (!live || !code || s === first || !(s === "rollcall" ? opensRollcall(me.sections) : me.sections.includes(s)) || ON_OPENING.includes(s as PageSection)) continue;
        await code().catch(() => undefined);
      }
      if (!live) return;
      // The roll call's page loads in its frame meanwhile, so the first tap on it is instant too.
      if (opensRollcall(me.sections)) setOpened((o) => (o.includes("rollcall") ? o : [...o, "rollcall"]));
      for (const s of PAGE_SECTIONS) {
        if (!live || s === first || !me.sections.includes(s) || ON_OPENING.includes(s)) continue;
        try {
          const loaded = await load(s);
          if (!live) return;
          setData((d) => ({ ...loaded, ...d }));
          if (loaded.alerts) setUnread(loaded.alerts.unread);
        } catch {
          // No signal: the figures this phone last had, so the part still opens with something (it asks again when opened).
          const kept = await load(s, fromPhone).catch(() => null);
          if (!live) return;
          if (kept) setData((d) => ({ ...kept, ...d }));
        }
      }
      // The helper on the phone keeps all of this now (the app's code, this page), also the first time, when the page came
      // before the helper was in charge: so one open with signal is enough for the next one to work with none.
      if (live) keepLoadedFiles();
    }, 1200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // Once per app start, when the first part is on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstShown]);

  const go = useCallback(
    (item: NavItem, push = true) => {
      const next: View = item === "finance" ? lastFinance.current : item === "customers" ? lastCustomers.current : item;
      if (next !== "home" && !(next === "rollcall" ? opensRollcall(me.sections) : me.sections.includes(next))) return;
      if (isFinance(next)) lastFinance.current = next;
      if (isCustomers(next)) lastCustomers.current = next;
      if (next === current.current) {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      scrollAt.current[current.current] = window.scrollY;
      current.current = next;
      setSection(next);
      const open = () => setOpened((o) => (o.includes(next) ? o : [...o, next]));
      // Opened before its figures came (with no signal they may never): the ones this phone last had come first, a moment
      // before the part shows; on screen it asks the website itself straight away, as always.
      if (keptOnPhone(next) && !openedRef.current.includes(next) && dataRef.current[next] === undefined) {
        void load(next, fromPhone)
          .then((kept) => setData((d) => ({ ...kept, ...d })))
          .catch(() => undefined)
          .finally(open);
      } else open();
      if (push) window.history.pushState(null, "", next === "prospects" ? prospectsPath.current : next === "whatsapp" ? chatsPath.current : hrefOf(next));
    },
    [me.sections]
  );

  // A prospect's page, opened from another part (a visit's Record, an alert).
  const openProspect = useCallback(
    (id: string) => {
      prospectsPath.current = prospectHref(id);
      setProspectAsk({ to: { id }, at: Date.now() });
      go("prospects");
    },
    [go]
  );

  // A WhatsApp chat, opened from an alert (an answer in a chat the team took over, 16 Dec 2026).
  const openChat = useCallback(
    (id: string) => {
      chatsPath.current = `/todo/whatsapp?chat=${encodeURIComponent(id)}`;
      setChatAsk({ id, at: Date.now() });
      go("whatsapp");
    },
    [go]
  );

  // Each part comes back where it was left.
  useLayoutEffect(() => {
    window.scrollTo(0, scrollAt.current[section] ?? 0);
  }, [section]);

  // The phone's back button moves between parts like pages.
  useEffect(() => {
    const onPop = () => {
      const s = sectionFrom(window.location.pathname);
      if (s) go(s, false);
      const tab = s === "rollcall" ? rollcallTabOf(window.location.hash) : null;
      if (tab) setRcAsk({ tab, at: Date.now() });
      if (s === "store" && window.location.hash === "#buy") setStoreAsk({ tab: "buy", at: Date.now() });
      if (s === "prospects") {
        const id = prospectOfPath(window.location.pathname);
        setProspectAsk({ to: id ? { id } : {}, at: Date.now() });
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [go]);

  // The office: the Alerts badge stays fresh while another part is on screen (the tab itself keeps its own count).
  useEffect(() => {
    if (!hasAlerts || section === "alerts") return;
    return startPolling(
      async () => {
        try {
          const response = await fetch("/api/alerts?count=1", { cache: "no-store" });
          if (response.ok) setUnread(((await response.json()) as { unread: number }).unread);
        } catch {
          /* no signal: the badge waits */
        }
      },
      30_000,
      120_000
    );
  }, [hasAlerts, section]);

  // The same count on the app's home-screen icon, where the phone allows it.
  useEffect(() => {
    if (!hasAlerts) return;
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    (unread > 0 ? nav.setAppBadge?.(unread) : nav.clearAppBadge?.())?.catch(() => {});
  }, [hasAlerts, unread]);

  // Sheets close on a tap outside, a pull down, or Esc on a laptop (useSheetGestures.ts).
  useSheetGestures();

  // Photos saved before they landed: the ones left from last time go on now, and the app says while any are going.
  useEffect(() => void resumeUploads(), []);
  const photosGoing = useSyncExternalStore(onUploads, waitingUploads, () => 0);

  const show = (s: View) => opened.includes(s) && (s === "home" || (s === "rollcall" ? opensRollcall(me.sections) : me.sections.includes(s)));
  // Finance's tabs, in the header of each of its parts; Customers' the same.
  const tabs = (s: FinanceSection) => <FinanceTabs me={me} current={s} onGo={go} />;
  const customerTabs = (s: CustomerSection) => <CustomerTabs me={me} current={s} onGo={go} />;

  return (
    <div className={appClass(me)} data-app="site">
      <InstallHint />
      {(photosGoing > 0 || (rcWaiting.n > 0 && section !== "rollcall")) && (
        <p className={styles.photosGoing} role="status">
          {[
            photosGoing > 0 && `${photosGoing === 1 ? "1 photo" : `${photosGoing} photos`} still uploading: keep the app open until it’s done`,
            rcWaiting.n > 0 &&
              section !== "rollcall" &&
              (rcWaiting.noSignal ? "Roll call: kept on this phone, it saves when the signal is back" : "Roll call: saving what was marked with no signal…"),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {show("home") && (
        <div hidden={section !== "home"}>
          <PartBoundary>
            <Dashboard
              me={me}
              active={section === "home"}
              firstHome={first === "home" ? firstHome : undefined}
              onReady={onHomeReady}
              onGo={go}
              onRollcall={(tab) => {
                setRcAsk({ tab, at: Date.now() });
                go("rollcall");
              }}
              onStoreTab={(tab) => setStoreAsk({ tab, at: Date.now() })}
              onTodoList={(list) => setListAsk({ list, at: Date.now() })}
              unread={unread}
            />
          </PartBoundary>
        </div>
      )}
      {show("todo") && (
        <div hidden={section !== "todo"}>
          <PartBoundary>
            <TodoApp
              me={me}
              active={section === "todo"}
              initialTasks={data.todo ?? null}
              initialList={initialList}
              listAsk={listAsk}
              openJob={openJob}
              phone={phone}
              startedOffline={startedOffline && first === "todo"}
              fresh={isFresh("todo")}
            />
          </PartBoundary>
        </div>
      )}
      {show("visits") && (
        <div hidden={section !== "visits"}>
          <PartBoundary>
            <VisitsApp
              me={me}
              active={section === "visits"}
              initial={data.visits ?? null}
              startedOffline={startedOffline && first === "visits"}
              fresh={isFresh("visits")}
              tabs={customerTabs("visits")}
              onRecord={me.sections.includes("prospects") ? openProspect : undefined}
            />
          </PartBoundary>
        </div>
      )}
      {show("prospects") && (
        <div hidden={section !== "prospects"}>
          <PartBoundary>
            <ProspectsApp
              me={me}
              active={section === "prospects"}
              initial={data.prospects ?? null}
              startedOffline={startedOffline && first === "prospects"}
              fresh={isFresh("prospects")}
              tabs={customerTabs("prospects")}
              ask={prospectAsk}
              onPath={onProspectsPath}
            />
          </PartBoundary>
        </div>
      )}
      {show("whatsapp") && (
        <div hidden={section !== "whatsapp"}>
          <PartBoundary>
            <WhatsAppApp
              me={me}
              active={section === "whatsapp"}
              initial={data.whatsapp ?? null}
              startedOffline={startedOffline && first === "whatsapp"}
              fresh={isFresh("whatsapp")}
              tabs={customerTabs("whatsapp")}
              ask={chatAsk}
              onPath={onChatsPath}
              onProspect={me.sections.includes("prospects") ? openProspect : undefined}
            />
          </PartBoundary>
        </div>
      )}
      {show("store") && (
        <div hidden={section !== "store"}>
          <PartBoundary>
            <StoreApp
              me={me}
              active={section === "store"}
              initial={data.store ?? null}
              startedOffline={startedOffline && first === "store"}
              ask={storeAsk}
              fresh={isFresh("store")}
            />
          </PartBoundary>
        </div>
      )}
      {show("expenses") && (
        <div hidden={section !== "expenses"}>
          <PartBoundary>
            <ExpensesApp
              me={me}
              active={section === "expenses"}
              initial={data.expenses ?? null}
              openEntry={openEntry}
              openDebit={openDebit}
              onSteel={() => go("steel")}
              payBill={payAsk}
              payOrder={orderPayAsk}
              tabs={tabs("expenses")}
              startedOffline={startedOffline && first === "expenses"}
              fresh={isFresh("expenses")}
            />
          </PartBoundary>
        </div>
      )}
      {show("orders") && (
        <div hidden={section !== "orders"}>
          <PartBoundary>
            <OrdersApp
              me={me}
              active={section === "orders"}
              initial={data.orders ?? null}
              startedOffline={startedOffline && first === "orders"}
              fresh={isFresh("orders")}
              tabs={tabs("orders")}
              ask={orderAsk}
              onBill={(bill) => {
                setSupplierAsk({ vendorId: bill.vendorId, bill, at: Date.now() });
                go("suppliers");
              }}
              onPay={(prefill) => {
                setOrderPayAsk({ prefill, at: Date.now() });
                go("expenses");
              }}
            />
          </PartBoundary>
        </div>
      )}
      {show("cashflow") && (
        <div hidden={section !== "cashflow"}>
          <PartBoundary>
            <CashflowApp
              me={me}
              active={section === "cashflow"}
              initial={data.cashflow ?? null}
              startedOffline={startedOffline && first === "cashflow"}
              fresh={isFresh("cashflow")}
              tabs={tabs("cashflow")}
              onBill={(vendorId) => {
                setSupplierAsk({ vendorId, at: Date.now() });
                go("suppliers");
              }}
              onOrder={(orderId) => {
                setOrderAsk({ orderId, at: Date.now() });
                go("orders");
              }}
              onFilings={() => go("filings")}
            />
          </PartBoundary>
        </div>
      )}
      {show("alerts") && (
        <div hidden={section !== "alerts"}>
          <PartBoundary>
            <AlertsApp
              me={me}
              active={section === "alerts"}
              initial={data.alerts ?? null}
              startedOffline={startedOffline && first === "alerts"}
              fresh={isFresh("alerts")}
              openAlert={openAlert}
              onUnread={setUnread}
              phone={phone}
              onProspect={me.sections.includes("prospects") ? openProspect : undefined}
              onChat={me.sections.includes("whatsapp") ? openChat : undefined}
            />
          </PartBoundary>
        </div>
      )}
      {show("concrete") && (
        <div hidden={section !== "concrete"}>
          <PartBoundary>
            <ConcreteApp
              me={me}
              active={section === "concrete"}
              initial={data.concrete ?? null}
              openTruck={openTruck}
              startedOffline={startedOffline && first === "concrete"}
              fresh={isFresh("concrete")}
              onOrder={
                me.sections.includes("orders")
                  ? (orderId) => {
                      setOrderAsk({ orderId, at: Date.now() });
                      go("orders");
                    }
                  : undefined
              }
            />
          </PartBoundary>
        </div>
      )}
      {show("buyers") && (
        <div hidden={section !== "buyers"}>
          <PartBoundary>
            <BuyersApp
              me={me}
              active={section === "buyers"}
              initial={data.buyers ?? null}
              startedOffline={startedOffline && first === "buyers"}
              fresh={isFresh("buyers")}
              tabs={tabs("buyers")}
            />
          </PartBoundary>
        </div>
      )}
      {show("asbuilt") && (
        <div hidden={section !== "asbuilt"}>
          <PartBoundary>
            <AsBuiltPart me={me} active={section === "asbuilt"} initial={data.asbuilt ?? null} startedOffline={startedOffline && first === "asbuilt"} />
          </PartBoundary>
        </div>
      )}
      {show("updates") && (
        <div hidden={section !== "updates"}>
          <PartBoundary>
            <UpdatesPart me={me} active={section === "updates"} initial={data.updates ?? null} startedOffline={startedOffline && first === "updates"} />
          </PartBoundary>
        </div>
      )}
      {show("steel") && (
        <div hidden={section !== "steel"}>
          <PartBoundary>
            <SteelApp me={me} active={section === "steel"} initial={data.steel ?? null} startedOffline={startedOffline && first === "steel"} fresh={isFresh("steel")} />
          </PartBoundary>
        </div>
      )}
      {show("spending") && (
        <div hidden={section !== "spending"}>
          <PartBoundary>
            <SpendingApp
              me={me}
              active={section === "spending"}
              initial={data.spending ?? null}
              startedOffline={startedOffline && first === "spending"}
              fresh={isFresh("spending")}
              tabs={tabs("spending")}
            />
          </PartBoundary>
        </div>
      )}
      {show("analysis") && (
        <div hidden={section !== "analysis"}>
          <PartBoundary>
            <AnalysisApp
              me={me}
              active={section === "analysis"}
              initial={data.analysis ?? null}
              startedOffline={startedOffline && first === "analysis"}
              fresh={isFresh("analysis")}
              tabs={tabs("analysis")}
            />
          </PartBoundary>
        </div>
      )}
      {show("filings") && (
        <div hidden={section !== "filings"}>
          <PartBoundary>
            <FilingsApp
              me={me}
              active={section === "filings"}
              initial={data.filings ?? null}
              startedOffline={startedOffline && first === "filings"}
              fresh={isFresh("filings")}
              tabs={tabs("filings")}
              open={openFiling}
            />
          </PartBoundary>
        </div>
      )}
      {show("market") && (
        <div hidden={section !== "market"}>
          <PartBoundary>
            <MarketApp
              me={me}
              active={section === "market"}
              initial={data.market ?? null}
              startedOffline={startedOffline && first === "market"}
              fresh={isFresh("market")}
              tabs={tabs("market")}
            />
          </PartBoundary>
        </div>
      )}
      {show("suppliers") && (
        <div hidden={section !== "suppliers"}>
          <PartBoundary>
            <SuppliersApp
              me={me}
              active={section === "suppliers"}
              initial={data.suppliers ?? null}
              startedOffline={startedOffline && first === "suppliers"}
              fresh={isFresh("suppliers")}
              onPay={(payment) => {
                setPayAsk({ payment, at: Date.now() });
                go("expenses");
              }}
              ask={supplierAsk}
              tabs={tabs("suppliers")}
            />
          </PartBoundary>
        </div>
      )}
      {show("rollcall") && (
        <div hidden={section !== "rollcall"}>
          <PartBoundary>
            <RollcallPart me={me} active={section === "rollcall"} ask={rcAsk} onTab={onRcTab} onWaiting={onRcWaiting} />
          </PartBoundary>
        </div>
      )}
      {/* Only the alerts carry a number on the bar (6 Nov 2026: none on Store; its shopping list says how many itself). */}
      <SiteNav me={me} current={section} onGo={go} badges={{ alerts: unread }} />
    </div>
  );
}
