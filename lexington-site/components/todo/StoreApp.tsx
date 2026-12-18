"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { FLOORS, money } from "@/lib/expenses/shared";
import {
  atReorderPoint,
  fmtQty,
  MAX_ITEM_NAME,
  MAX_MOVE_NOTE,
  ghanaDay,
  qtyUnit,
  stillOut,
  toolWord,
  TRADE_NAMES,
  UNDO_MINUTES,
  type CheckKind,
  type MoveKind,
  type StoreCheck,
  type StoreData,
  type StoreEntry,
  type StoreItem,
  type StoreTool,
  type StoreWorker,
  type ToolOut,
  type ToolRepair,
  type Trade,
} from "@/lib/store/shared";
import { photoAt, type TodoMe } from "@/lib/todo/shared";
import { categoryOf, guessCategory, guessItemTrade, STORE_CATEGORIES, tradeOfItem, type StoreCategory } from "@/lib/store/categories";
import type { StoreDouble } from "@/lib/store/doubles";
import { buyListText, buyQty, gotLines, lineName, toBuyLines, type BuyLine, type StoreBuy } from "@/lib/store/shopping";
import { AccessSheet } from "./AccessSheet";
import { dayName, errorText, send, startPolling, when } from "./api";
import { QtyPicker } from "./QtyPicker";
import site from "./Site.module.css";
import { SiteHeader, SiteMenu } from "./SiteChrome";
import { CameraIcon, EntryPhoto, minutesSince, PhotoField, time, TradeChips, TradeFilter, UnitPicker } from "./StoreBits";
import { CheckSheet, CheckStrip, DaysSheet } from "./StoreChecks";
import { DeliveriesBar, DeliveriesSheet, WalkInSheet } from "./StoreDeliveries";
import { RepairSheet, repairListText, ReportSheet } from "./StoreRepairs";
import { DoubleAsk, findEntry, sameWords, TogetherSheet, useDoubleCheck, type ListEntry, type SameAnswer } from "./StoreDoubles";
import { AddBuySheet, BuySheet, ShopButton, ShoppingTab } from "./StoreShopping";
import { ToToolBox } from "./StoreSwitch";
import { maybeDoubles, ToCheckSheet, toCheckOf } from "./StoreToCheck";
import { EditToolSheet, isLate, NewToolSheet, outByTool, ReturnSheet, TakeOutSheet, ToolSheet, ToolsTab } from "./StoreTools";
import { WorkerPick } from "./StoreWorkerPick";
import styles from "./Todo.module.css";
import { useUploadSlot } from "./useUploadSlot";

type Tab = "stock" | "tools" | "buy" | "history";
type Sheet =
  | { kind: "item"; id: string }
  | { kind: "move"; id: string; move: MoveKind }
  | { kind: "new" }
  | { kind: "edit"; id: string; back?: "toCheck" }
  | { kind: "tool"; toolId: string }
  | { kind: "takeOut"; first?: string; back?: string }
  | { kind: "return"; outIds: string[]; back?: string }
  | { kind: "newTool" }
  | { kind: "editTool"; toolId: string; back?: "toCheck" }
  | { kind: "toCheck" }
  | { kind: "repair"; id: string; back?: string }
  | { kind: "report"; toolId: string }
  | { kind: "check"; check: CheckKind }
  | { kind: "days" }
  | { kind: "together"; from: StoreDouble["kind"]; fromId: string; into: StoreDouble["kind"]; intoId: string }
  // The shopping list: one line (a store item at its reorder point by the item's id, something added by its own),
  // adding to it (more of a store item or a tool, from its page), changing what was added.
  | { kind: "buy"; key: string }
  | { kind: "addBuy"; itemId?: string; toolId?: string }
  | { kind: "editBuy"; id: string }
  // Deliveries at the store door: what's expected, and something nobody said was coming.
  | { kind: "deliveries" }
  | { kind: "walkin" };
type ToastData = { text: string; tone?: "error"; onUndo?: () => void };

const MOVE_TITLE: Record<MoveKind, string> = { out: "Take out", back: "Brought back", in: "Add stock", count: "Count" };
const MOVE_DONE: Record<MoveKind, string> = { out: "Taken out", back: "Brought back", in: "Added", count: "Counted" };

function counted(diff: number, unit: string) {
  if (diff === 0) return "Matches the record";
  return diff < 0 ? `${qtyUnit(-diff, unit)} missing` : `${qtyUnit(diff, unit)} more than the record`;
}

/** One line in a history list: what moved, how much, and who. */
function EntryLine({ entry, item, showName, isAdmin }: { entry: StoreEntry; item: StoreItem | undefined; showName: boolean; isAdmin: boolean }) {
  const unit = item?.unit ?? "";
  const name = showName ? ` · ${item?.name ?? "Item no longer in the store"}` : "";
  let head: React.ReactNode;
  let sub: string[] = [];
  let tone = "";
  if (entry.kind === "arrived") {
    const confirming = entry.expected !== null && entry.expected !== undefined && entry.diff !== entry.qty;
    head = (
      <>
        {confirming ? (
          <>Arrived: {qtyUnit(entry.qty, unit)}</>
        ) : (
          <span className={site.plus}>+{qtyUnit(entry.qty, unit)}</span>
        )}
        {name}
      </>
    );
    sub.push(confirming ? "Delivery checked in (it was paid for)" : "Delivery checked in");
    if (confirming && entry.diff) sub.push(entry.diff < 0 ? `${qtyUnit(-entry.diff, unit)} short of the ${qtyUnit(entry.expected ?? 0, unit)} paid for` : `${qtyUnit(entry.diff, unit)} more than paid for`);
    if (!confirming && entry.expected && entry.expected !== entry.qty) sub.push(`${qtyUnit(entry.expected, unit)} ordered`);
    if (entry.ref) sub.push(entry.ref);
    tone = entry.diff !== null && entry.diff < 0 && confirming ? site.entryBad : "";
  } else if (entry.kind === "bought" && entry.paidOnly) {
    head = (
      <>
        Paid for: {qtyUnit(entry.qty, unit)}
        {name}
      </>
    );
    sub.push("already in the store (checked in when it came)");
    if (isAdmin && entry.amount !== undefined) sub.push(money(entry.amount));
    if (isAdmin && entry.supplier) sub.push(entry.supplier);
  } else if (entry.kind === "count") {
    head = (
      <>
        {entry.opening ? "Starting count" : "Count"}: {qtyUnit(entry.qty, unit)}
        {name}
      </>
    );
    if (!entry.opening && entry.diff !== null) {
      sub.push(counted(entry.diff, unit));
      tone = entry.diff < 0 ? site.entryBad : entry.diff > 0 ? site.entryOdd : site.entryGood;
    }
  } else {
    head = (
      <>
        <span className={entry.kind === "out" ? site.minus : site.plus}>
          {entry.kind === "out" ? "−" : "+"}
          {qtyUnit(entry.qty, unit)}
        </span>
        {name}
      </>
    );
    if (entry.kind === "bought") {
      sub.push("Bought");
      if (isAdmin && entry.amount !== undefined) sub.push(money(entry.amount));
      if (isAdmin && entry.supplier) sub.push(entry.supplier);
      if (entry.date) sub.push(`paid ${new Date(entry.date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`);
    }
    if (entry.kind === "back") sub.push("Brought back");
    if (entry.kind === "in") sub.push("Added by the office");
    if (entry.floor) sub.push(entry.floor);
    if (entry.person) sub.push(entry.kind === "out" ? `taken by ${entry.person}` : `by ${entry.person}`);
  }
  if (entry.note) sub.push(`“${entry.note}”`);
  sub = sub.filter(Boolean);
  return (
    <div className={site.entryText}>
      <p className={site.entryHead}>{head}</p>
      {sub.length > 0 && <p className={`${site.entrySub} ${tone}`}>{sub.join(" · ")}</p>}
      <p className={site.entryWho}>
        {entry.by ? `${entry.kind === "bought" ? "Logged" : "Recorded"} by ${entry.by} · ` : ""}
        {time(entry.at)}
      </p>
    </div>
  );
}

export function StoreApp({
  me,
  active,
  initial,
  startedOffline,
  ask,
  fresh,
}: {
  me: TodoMe;
  /** On screen: only then does it keep itself fresh. */
  active: boolean;
  /** Null when the app opened on another part and the store hasn't arrived yet. */
  initial: StoreData | null;
  startedOffline: boolean;
  /** A tab asked for from outside (the home page's To buy tile, the address's #buy). */
  ask: { tab: "buy"; at: number } | null;
  /** The page came with this part's data just now (it's the part the app opened on). */
  fresh: boolean;
}) {
  const isAdmin = me.kind === "admin";
  const [items, setItems] = useState(initial?.items ?? []);
  const [history, setHistory] = useState(initial?.history ?? []);
  const [tools, setTools] = useState<StoreTool[]>(initial?.tools ?? []);
  const [toolOuts, setToolOuts] = useState<ToolOut[]>(initial?.toolOuts ?? []);
  const [repairs, setRepairs] = useState<ToolRepair[]>(initial?.repairs ?? []);
  const [checks, setChecks] = useState<StoreCheck[]>(initial?.checks ?? []);
  const [buys, setBuys] = useState<StoreBuy[]>(initial?.buys ?? []);
  // Its lines on an order still to place (lib/orders): their order's number.
  const [onOrder, setOnOrder] = useState<Record<string, string>>(initial?.onOrder ?? {});
  // What's to come in at the store door (lib/store/deliveries.ts).
  const [expected, setExpected] = useState(initial?.expected ?? []);
  // The shopping list's line being ticked (or put back) just now.
  const [buyBusy, setBuyBusy] = useState<string | null>(null);
  // Opening and closing photos from before the month the page keeps fresh (asked for in the days list).
  const [olderChecks, setOlderChecks] = useState<StoreCheck[]>([]);
  const [olderState, setOlderState] = useState<"more" | "loading" | "end">("more");
  const [loaded, setLoaded] = useState(initial !== null);
  const [tab, setTab] = useState<Tab>("stock");
  const [search, setSearch] = useState("");
  // One category shown (a chip tapped), or all of them under their headings; and one trade's, or everyone's.
  const [cat, setCat] = useState<StoreCategory | "all">("all");
  const [trade, setTrade] = useState<Trade | "any">("any");
  const [showHidden, setShowHidden] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [offline, setOffline] = useState(startedOffline);
  const [signedOut, setSignedOut] = useState(false);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const [armed, setArmed] = useState<string | null>(null);
  // The roll call's workers, to pick who takes things out (Niko, 18 Dec 2026: "Names need to match store room and
  // employees"): asked for when the store is opened, and again before a pick when it's over 5 minutes old (someone
  // added in the roll call this morning is there), never with the store's look every few seconds.
  const [workers, setWorkers] = useState<StoreWorker[] | null>(null);
  const [workersFailed, setWorkersFailed] = useState(false);
  const workersAt = useRef(0);
  // An answer that left the server before this phone's last change would show the old number for
  // a moment: such answers are skipped (the next one is only seconds away).
  const localAt = useRef(0);
  const inFlight = useRef(false);
  const lastServer = useRef("");
  const lastLoadedAt = useRef(0);
  const skipFirst = useRef(fresh);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showToast = useCallback((data: ToastData) => {
    clearTimeout(toastTimer.current);
    setToast(data);
    toastTimer.current = setTimeout(() => setToast(null), data.onUndo ? 7000 : 3500);
  }, []);

  // The store as the server has it after a change made here (a delivery checked in).
  const applyStore = useCallback((data: StoreData) => {
    localAt.current = Date.now();
    setItems(data.items);
    setHistory(data.history);
    setTools(data.tools ?? []);
    setToolOuts(data.toolOuts ?? []);
    setRepairs(data.repairs ?? []);
    setChecks(data.checks ?? []);
    setBuys(data.buys ?? []);
    setOnOrder(data.onOrder ?? {});
    setExpected(data.expected ?? []);
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    const startedAt = Date.now();
    try {
      const response = await fetch("/api/store", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        setSignedOut(true);
        return;
      }
      if (!response.ok) throw new Error("refresh failed");
      const text = await response.text();
      lastLoadedAt.current = Date.now();
      setLoaded(true);
      setOffline(false);
      // Unchanged: leave the screen alone.
      if (text === lastServer.current || startedAt < localAt.current) return;
      lastServer.current = text;
      const data = JSON.parse(text) as StoreData;
      setItems(data.items);
      setHistory(data.history);
      setTools(data.tools ?? []);
      setToolOuts(data.toolOuts ?? []);
      setRepairs(data.repairs ?? []);
      setChecks(data.checks ?? []);
      setBuys(data.buys ?? []);
      setOnOrder(data.onOrder ?? {});
      setExpected(data.expected ?? []);
    } catch {
      setOffline(true);
    } finally {
      inFlight.current = false;
    }
  }, []);

  // Live while on screen: every 10 seconds while someone is using it, every minute when it just
  // sits open (each look is a request on the database's monthly allowance).
  useEffect(() => {
    if (!active) return;
    // Opened on this part: what the page came with is fresh. Otherwise look again at once.
    if (skipFirst.current) skipFirst.current = false;
    else if (Date.now() - lastLoadedAt.current > 4_000) void refresh();
    return startPolling(refresh, 10_000, 60_000);
  }, [active, refresh]);

  const loadWorkers = useCallback(async (again = false) => {
    if (!again && Date.now() - workersAt.current < 5 * 60_000) return;
    workersAt.current = Date.now();
    try {
      const response = await fetch("/api/store/workers", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        setSignedOut(true);
        return;
      }
      if (!response.ok) throw new Error("workers list failed");
      const data = (await response.json()) as { workers: StoreWorker[] };
      setWorkers(data.workers);
      setWorkersFailed(false);
    } catch {
      workersAt.current = 0;
      setWorkersFailed(true);
    }
  }, []);
  const retryWorkers = () => {
    setWorkersFailed(false);
    void loadWorkers(true);
  };
  const asksWho = sheet?.kind === "takeOut" || (sheet?.kind === "move" && (sheet.move === "out" || sheet.move === "back"));
  useEffect(() => {
    if (active || asksWho) void loadWorkers();
  }, [active, asksWho, loadWorkers]);

  // The shopping list: what's to buy (added, and the store's items at their reorder point), and what was got lately.
  const lines = useMemo(() => toBuyLines(items, tools, buys), [items, tools, buys]);
  const got = useMemo(() => gotLines(items, tools, buys), [items, tools, buys]);

  // Opened on the list: the address's #buy (a phone alert, the home page's tile), or asked for by the app.
  const hashRead = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (window.location.pathname.startsWith("/todo/store") && window.location.hash === "#buy") setTab("buy");
      hashRead.current = true;
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!ask) return;
    const timer = setTimeout(() => setTab(ask.tab), 0);
    return () => clearTimeout(timer);
  }, [ask]);
  // The address follows the list while the store is on screen (so the phone's reload stays on it).
  useEffect(() => {
    if (!active || !hashRead.current || !window.location.pathname.startsWith("/todo/store")) return;
    const want = tab === "buy" ? "#buy" : "";
    if (window.location.hash !== want) window.history.replaceState(null, "", `/todo/store${want}`);
  }, [active, tab]);

  const applyItem = useCallback((item: StoreItem | null, entry?: StoreEntry, removed?: string) => {
    localAt.current = Date.now();
    if (item) {
      setItems((list) =>
        (list.some((i) => i.id === item.id) ? list.map((i) => (i.id === item.id ? item : i)) : [...list, item]).sort((a, b) =>
          a.name.localeCompare(b.name, "en", { sensitivity: "base" })
        )
      );
    }
    if (entry) setHistory((list) => [entry, ...list.filter((e) => e.id !== entry.id)]);
    if (removed) setHistory((list) => list.filter((e) => e.id !== removed));
  }, []);

  /** Take-outs as the server has them now (new, changed or, with removed, gone). */
  const applyOuts = useCallback((outs: ToolOut[], removed?: string) => {
    localAt.current = Date.now();
    setToolOuts((list) => {
      const fresh = new Set(outs.map((o) => o.id));
      const kept = list.filter((o) => !fresh.has(o.id) && o.id !== removed);
      return [...kept, ...outs].sort((a, b) => b.at.localeCompare(a.at));
    });
  }, []);
  /** Repairs as the website has them now: these (new or changed), and for `tools`, every one of theirs. */
  const applyRepairs = useCallback((list: ToolRepair[], opts: { tools?: string[]; removed?: string } = {}) => {
    localAt.current = Date.now();
    setRepairs((now) => {
      const fresh = new Set(list.map((r) => r.id));
      const kept = now.filter((r) => !fresh.has(r.id) && r.id !== opts.removed && !opts.tools?.includes(r.toolId));
      return [...list, ...kept].sort((a, b) => b.at.localeCompare(a.at));
    });
  }, []);
  const applyTool = useCallback((tool: StoreTool | null) => {
    if (!tool) return;
    localAt.current = Date.now();
    setTools((list) =>
      (list.some((t) => t.id === tool.id) ? list.map((t) => (t.id === tool.id ? tool : t)) : [...list, tool]).sort((a, b) =>
        a.name.localeCompare(b.name, "en", { sensitivity: "base" })
      )
    );
  }, []);
  const failed = useCallback(
    (e: unknown) => {
      if ((e as { status?: number }).status === 401) setSignedOut(true);
      showToast({ text: errorText(e), tone: "error" });
    },
    [showToast]
  );

  const undoOut = useCallback(
    async (out: ToolOut) => {
      setArmed(null);
      try {
        await send(`/api/store/tools/out/${out.id}`, "DELETE");
        applyOuts([], out.id);
        showToast({ text: "Taken off the record" });
      } catch (e) {
        failed(e);
      }
    },
    [applyOuts, showToast, failed]
  );
  const undoReturn = useCallback(
    async (out: ToolOut, key: string) => {
      setArmed(null);
      try {
        const { out: after, tool } = await send<{ out: ToolOut | null; tool: StoreTool | null }>(`/api/store/tools/back/${out.id}/${key}`, "DELETE");
        applyOuts(after ? [after] : [], after ? undefined : out.id);
        applyTool(tool);
        showToast({ text: "Out again" });
        void refresh();
      } catch (e) {
        failed(e);
      }
    },
    [applyOuts, applyTool, showToast, failed, refresh]
  );
  const markLost = useCallback(
    async (out: ToolOut) => {
      try {
        const { outs, tool } = await send<{ outs: ToolOut[]; tool: StoreTool | null }>("/api/store/tools/back", "POST", { lost: out.id });
        applyOuts(outs);
        applyTool(tool);
        const saved = outs[0];
        const key = saved?.returns[saved.returns.length - 1]?.key;
        showToast({ text: `Marked lost (it was with ${out.person})`, onUndo: saved && key ? () => void undoReturn(saved, key) : undefined });
      } catch (e) {
        failed(e);
      }
    },
    [applyOuts, applyTool, showToast, failed, undoReturn]
  );

  /** A line of the shopping list as the server has it now (new or changed), or gone. */
  const applyBuy = useCallback((buy: StoreBuy | null, removed?: string) => {
    localAt.current = Date.now();
    setBuys((list) => {
      const kept = list.filter((b) => b.id !== removed && b.id !== buy?.id);
      return buy ? [buy, ...kept] : kept;
    });
  }, []);

  const applyCheck = useCallback((check: StoreCheck | null, removed?: string) => {
    localAt.current = Date.now();
    const drop = (list: StoreCheck[]) => list.filter((c) => c.id !== removed && c.id !== check?.id);
    setChecks((list) => (check ? [check, ...drop(list)] : drop(list)).sort((a, b) => b.at.localeCompare(a.at)));
    if (removed) setOlderChecks((list) => list.filter((c) => c.id !== removed));
  }, []);
  const undoCheck = useCallback(
    async (check: StoreCheck) => {
      setArmed(null);
      try {
        await send(`/api/store/checks/${check.id}`, "DELETE");
        applyCheck(null, check.id);
        showToast({ text: "Taken off the record" });
      } catch (e) {
        failed(e);
      }
    },
    [applyCheck, showToast, failed]
  );
  const loadOlderChecks = useCallback(async () => {
    const oldest = [...checks, ...olderChecks].map((c) => c.at).sort()[0];
    if (!oldest) return setOlderState("end");
    setOlderState("loading");
    try {
      const response = await fetch(`/api/store/checks?before=${encodeURIComponent(oldest)}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Couldn't load the older days. Check your signal.");
      const more = data.checks as StoreCheck[];
      setOlderChecks((list) => [...list, ...more.filter((c) => !list.some((o) => o.id === c.id))]);
      setOlderState(more.length ? "more" : "end");
    } catch (e) {
      setOlderState("more");
      failed(e);
    }
  }, [checks, olderChecks, failed]);

  const undo = useCallback(
    async (id: string) => {
      setArmed(null);
      try {
        const { item } = await send<{ item: StoreItem | null }>(`/api/store/moves/${id}`, "DELETE");
        applyItem(item, undefined, id);
        showToast({ text: "Taken off the record" });
      } catch (e) {
        if ((e as { status?: number }).status === 401) setSignedOut(true);
        showToast({ text: errorText(e), tone: "error" });
      }
    },
    [applyItem, showToast]
  );

  const removeItem = useCallback(
    (item: StoreItem) => {
      localAt.current = Date.now();
      setItems((list) => list.filter((i) => i.id !== item.id));
      setHistory((list) => list.filter((e) => e.itemId !== item.id));
      setSheet(null);
      showToast({ text: `Deleted ${item.name}` });
    },
    [showToast]
  );
  const removeTool = useCallback(
    (tool: StoreTool) => {
      localAt.current = Date.now();
      setTools((list) => list.filter((t) => t.id !== tool.id));
      setToolOuts((list) => list.filter((o) => o.toolId !== tool.id));
      setSheet(null);
      showToast({ text: `Deleted ${tool.name}` });
    },
    [showToast]
  );

  const changeItem = useCallback(
    async (item: StoreItem, change: Record<string, unknown>, done: string) => {
      try {
        const { item: saved } = await send<{ item: StoreItem }>(`/api/store/items/${item.id}`, "PATCH", change);
        applyItem(saved);
        showToast({ text: done });
      } catch (e) {
        showToast({ text: errorText(e), tone: "error" });
      }
    },
    [applyItem, showToast]
  );

  /** Ticked at the shop (got), or not got after all (back on the list). Answers whether it saved. */
  const setLineGot = useCallback(
    async function save(target: { kind: "buy" | "reorder"; key: string; name: string }, isGot: boolean): Promise<boolean> {
      setBuyBusy(target.key);
      try {
        if (target.kind === "buy") {
          const { buy, item } = await send<{ buy: StoreBuy; item?: StoreItem }>(`/api/store/buys/${target.key}`, "PATCH", { action: isGot ? "got" : "back" });
          applyBuy(buy);
          if (item) applyItem(item);
        } else {
          const { item } = await send<{ item: StoreItem }>("/api/store/buys/reorder", "POST", { itemId: target.key, got: isGot });
          applyItem(item);
        }
        showToast(isGot ? { text: `Got: ${target.name}`, onUndo: () => void save(target, false) } : { text: `${target.name}: back on the list` });
        return true;
      } catch (e) {
        failed(e);
        return false;
      } finally {
        setBuyBusy(null);
      }
    },
    [applyBuy, applyItem, showToast, failed]
  );

  /* ---------- what to show ---------- */

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const stocked = useMemo(() => items.filter((i) => i.stocked), [items]);
  const hidden = useMemo(() => items.filter((i) => !i.stocked), [items]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stocked.filter((i) => (!q || i.name.toLowerCase().includes(q)) && (trade === "any" || tradeOfItem(i) === trade));
  }, [stocked, search, trade]);
  const tradeCounts = useMemo(() => {
    const counts = new Map<Trade, number>();
    for (const i of stocked) counts.set(tradeOfItem(i), (counts.get(tradeOfItem(i)) ?? 0) + 1);
    return counts;
  }, [stocked]);
  const shownGroups = useMemo(() => byCategory(shown).filter(([c]) => cat === "all" || c === cat), [shown, cat]);
  const chips = useMemo(() => byCategory(stocked).map(([c, l]) => [c, l.length] as const), [stocked]);
  const dismissed = useMemo(() => stocked.filter((i) => atReorderPoint(i) && i.reorderDismissed), [stocked]);
  // The workers picked lately (newest first), offered as buttons when picking who takes something.
  const recentWorkers = useMemo(() => {
    const picks = [...history, ...toolOuts].filter((e) => e.workerId).sort((a, b) => b.at.localeCompare(a.at));
    return [...new Set(picks.map((e) => e.workerId as string))].slice(0, 8);
  }, [history, toolOuts]);
  const toolById = useMemo(() => new Map(tools.map((t) => [t.id, t])), [tools]);
  const toolName = useCallback((id: string) => toolById.get(id)?.name ?? "A tool no longer on the list", [toolById]);
  const toolsOut = useMemo(() => [...outByTool(toolOuts).values()].reduce((a, b) => a + b, 0), [toolOuts]);
  const toolsLate = useMemo(() => toolOuts.some(isLate), [toolOuts]);
  const allChecks = useMemo(() => [...checks, ...olderChecks.filter((o) => !checks.some((c) => c.id === o.id))], [checks, olderChecks]);
  const days = useMemo(() => {
    const groups: { day: string; entries: StoreEntry[] }[] = [];
    for (const e of history) {
      const day = dayName(e.at);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.entries.push(e);
      else groups.push({ day, entries: [e] });
    }
    return groups;
  }, [history]);

  // The office's check of what the site logins added (only the office's data carries the mark).
  const toCheck = useMemo(() => (isAdmin ? toCheckOf(items, tools) : []), [isAdmin, items, tools]);
  const doublesToCheck = useMemo(() => maybeDoubles(toCheck, items, tools), [toCheck, items, tools]);
  const togetherFrom: ListEntry | null = sheet?.kind === "together" ? findEntry({ kind: sheet.from, id: sheet.fromId }, items, tools) : null;
  const togetherInto: ListEntry | null = sheet?.kind === "together" ? findEntry({ kind: sheet.into, id: sheet.intoId }, items, tools) : null;

  /** "Yes, it's this one" when adding: the one on the list as it is now, and what became of the count. */
  const sameDone = useCallback(
    (answer: SameAnswer, adding: "item" | "tool", n: number) => {
      if (answer.item) applyItem(answer.item, answer.entry);
      if (answer.tool) applyTool(answer.tool);
      // A material counted in another unit: open it, to count it there.
      const openIt = answer.item && adding === "item" && answer.counted !== "recorded";
      setSheet(openIt ? { kind: "item", id: answer.item!.id } : null);
      if (answer.item && adding === "tool") setTab("stock");
      if (answer.tool && adding === "item") setTab("tools");
      showToast({ text: sameWords(answer, adding, n) });
    },
    [applyItem, applyTool, showToast]
  );

  const canUndo = (e: StoreEntry) => e.kind !== "bought" && (isAdmin || (e.mine && minutesSince(e.at) < UNDO_MINUTES));
  const current = sheet && (sheet.kind === "item" || sheet.kind === "move" || sheet.kind === "edit") ? byId.get(sheet.id) : undefined;
  const currentTool = sheet && (sheet.kind === "tool" || sheet.kind === "editTool") ? toolById.get(sheet.toolId) : undefined;
  const currentRepair = sheet?.kind === "repair" ? repairs.find((r) => r.id === sheet.id) : undefined;
  const reportTool = sheet?.kind === "report" ? toolById.get(sheet.toolId) : undefined;
  const repairBack = sheet?.kind === "repair" && sheet.back ? sheet.back : null;
  // The shopping list's line open (it may have moved to "got" meanwhile), and what's being changed.
  const buyLine = sheet?.kind === "buy" ? (lines.find((l) => l.key === sheet.key) ?? got.find((l) => l.key === sheet.key) ?? null) : null;
  const editBuy = sheet?.kind === "editBuy" ? (buys.find((b) => b.id === sheet.id) ?? null) : null;
  /** The shopping list's line for a store item or a tool, if it's on it. */
  const lineFor = (kind: "item" | "tool", id: string): BuyLine | undefined =>
    lines.find((l) => (kind === "item" ? l.item?.id === id : l.kind === "buy" && l.buy.toolId === id));

  const orderText = () => buyListText(lines);
  const copyRepairs = async () => {
    try {
      await navigator.clipboard.writeText(repairListText(repairs, toolName));
      showToast({ text: "Repair list copied: paste it in WhatsApp" });
    } catch {
      showToast({ text: "Couldn't copy here. Long-press the list instead.", tone: "error" });
    }
  };
  const copyOrder = async () => {
    try {
      await navigator.clipboard.writeText(orderText());
      showToast({ text: "Shopping list copied: paste it in WhatsApp" });
    } catch {
      showToast({ text: "Couldn't copy here. Long-press the list instead.", tone: "error" });
    }
  };

  const itemRow = (item: StoreItem) => {
    const flag = item.level < 0 ? "Below zero: count it" : atReorderPoint(item) ? (item.reorderDismissed ? "Low (no reorder needed)" : "Time to reorder") : null;
    return (
      <button key={item.id} type="button" className={site.itemRow} onClick={() => setSheet({ kind: "item", id: item.id })}>
        {item.photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- a resized copy from the image store
          <img className={site.itemThumb} src={photoAt(item.photoUrl, 120)} alt="" loading="lazy" />
        ) : (
          <span className={site.itemThumbEmpty} aria-hidden="true">
            <CameraIcon />
          </span>
        )}
        <span className={site.itemName}>
          {item.name}
          <small className={item.level < 0 ? site.flagBad : flag ? site.flagLow : undefined}>
            {tradeOfItem(item) !== "all" ? `${TRADE_NAMES[tradeOfItem(item)]} · ` : ""}
            {flag ?? (item.lastCountAt ? `Counted ${when(item.lastCountAt)}` : "Not counted yet")}
          </small>
        </span>
        <span className={item.level < 0 ? site.levelBad : atReorderPoint(item) ? site.levelLow : site.level}>
          {fmtQty(item.level)} <small>{item.unit}</small>
        </span>
      </button>
    );
  };

  return (
    <>
      <SiteHeader
        title="Store room"
        sub={`${stocked.length} item${stocked.length === 1 ? "" : "s"} · ${lines.length} to buy${toolsOut ? ` · ${toolsOut} ${toolWord(toolsOut)} out` : ""}`}
        onMenu={() => setMenuOpen(true)}
      >
        <div className={`${styles.tabs} ${styles.tabs4}`} role="tablist">
          <button type="button" role="tab" aria-selected={tab === "stock"} className={tab === "stock" ? styles.tabOn : styles.tab} onClick={() => setTab("stock")}>
            Stock
          </button>
          <button type="button" role="tab" aria-selected={tab === "tools"} className={tab === "tools" ? styles.tabOn : styles.tab} onClick={() => setTab("tools")}>
            Tools
            {toolsOut > 0 && (
              <span className={`${styles.tabCount} ${toolsLate ? styles.tabCountLate : ""}`} aria-label={toolsLate ? `${toolsOut} out, some since an earlier day` : `${toolsOut} out`}>
                {toolsOut}
              </span>
            )}
          </button>
          <button type="button" role="tab" aria-selected={tab === "buy"} className={tab === "buy" ? styles.tabOn : styles.tab} onClick={() => setTab("buy")}>
            To buy
            {lines.length > 0 && <span className={styles.tabCount}>{lines.length}</span>}
          </button>
          <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? styles.tabOn : styles.tab} onClick={() => setTab("history")}>
            Moved
          </button>
        </div>
      </SiteHeader>

      {signedOut && (
        <div className={styles.banner} role="alert">
          You&rsquo;ve been signed out. <a href="/todo/store">Sign in again</a>
        </div>
      )}
      {offline && !signedOut && (
        <div className={styles.banner} role="status">
          No signal: showing the store as it was. It updates by itself when the signal is back.
        </div>
      )}

      <main className={styles.main}>
        {!loaded && <p className={styles.loading}>Loading the store…</p>}
        {loaded && <CheckStrip checks={checks} onCheck={(check) => setSheet({ kind: "check", check })} onDays={() => setSheet({ kind: "days" })} />}
        {loaded && toCheck.length > 0 && (
          <button type="button" className={site.toCheckBar} onClick={() => setSheet({ kind: "toCheck" })}>
            <b>
              {toCheck.length} new {toCheck.length === 1 ? "thing" : "things"} to check
            </b>
            <span>
              added by {[...new Set(toCheck.map((e) => (e.type === "item" ? e.item.review!.by : e.tool.review!.by)))].join(", ")}: check the names and how many
              {doublesToCheck ? ` · ${doublesToCheck} might be ${doublesToCheck === 1 ? "a double" : "doubles"}` : ""}
            </span>
          </button>
        )}

        {loaded && tab === "tools" && (
          <ToolsTab
            me={me}
            tools={tools}
            outs={toolOuts}
            repairs={repairs}
            onOpenRepair={(id) => setSheet({ kind: "repair", id })}
            onCopyRepairs={() => void copyRepairs()}
            onOpenTool={(toolId) => setSheet({ kind: "tool", toolId })}
            onTakeOut={(first) => setSheet({ kind: "takeOut", first })}
            onReturn={(outIds) => setSheet({ kind: "return", outIds })}
            onNewTool={() => setSheet({ kind: "newTool" })}
            onOpenPhoto={setLightbox}
            onUndoOut={(out) => void undoOut(out)}
            onUndoReturn={(out, key) => void undoReturn(out, key)}
          />
        )}

        {loaded && tab === "stock" && (
          <>
            <DeliveriesBar expected={expected} onOpen={() => setSheet({ kind: "deliveries" })} />
            <div className={site.findBar}>
              <input
                className={styles.input}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find an item…"
                aria-label="Find an item"
                enterKeyHint="search"
              />
              <button type="button" className={site.newButton} onClick={() => setSheet({ kind: "new" })}>
                + New item
              </button>
            </div>
            <TradeFilter value={trade} onChange={setTrade} counts={tradeCounts} />
            {chips.length > 1 && (
              <div className={site.catChips} role="group" aria-label="Categories">
                <button type="button" className={cat === "all" ? styles.chipOn : styles.chip} aria-pressed={cat === "all"} onClick={() => setCat("all")}>
                  All
                </button>
                {chips.map(([c, n]) => (
                  <button key={c} type="button" className={cat === c ? styles.chipOn : styles.chip} aria-pressed={cat === c} onClick={() => setCat(cat === c ? "all" : c)}>
                    {c} <span className={site.catCount}>{n}</span>
                  </button>
                ))}
              </div>
            )}
            {shownGroups.length === 0 ? (
              <p className={styles.empty}>
                {stocked.length === 0
                  ? "Nothing in the store yet. Tap + New item for each thing on the shelves, take a photo and say how many there are. Materials bought from now on come in by themselves when the office logs the payment."
                  : "Nothing matches."}
              </p>
            ) : (
              shownGroups.map(([c, list]) => (
                <section key={c} className={site.catGroup} aria-label={c}>
                  <h2 className={styles.groupTitle}>
                    {c} <span>{list.length}</span>
                  </h2>
                  <div className={site.itemList}>{list.map(itemRow)}</div>
                </section>
              ))
            )}
            {isAdmin && hidden.length > 0 && (
              <section className={styles.group}>
                <button type="button" className={styles.linkButton} onClick={() => setShowHidden(!showHidden)}>
                  {showHidden ? "Hide" : "Show"} {hidden.length} not kept in the store
                </button>
                {showHidden && <div className={site.itemList}>{hidden.map(itemRow)}</div>}
              </section>
            )}
          </>
        )}

        {loaded && tab === "buy" && (
          <ShoppingTab
            me={me}
            lines={lines}
            got={got}
            dismissed={dismissed}
            onOrder={onOrder}
            busy={buyBusy}
            onAdd={() => setSheet({ kind: "addBuy" })}
            onCopy={() => void copyOrder()}
            onOpen={(key) => setSheet({ kind: "buy", key })}
            onGot={(line) => void setLineGot({ kind: line.kind, key: line.key, name: lineName(line) }, true)}
            onBack={(line) => void setLineGot({ kind: line.kind, key: line.key, name: lineName(line) }, false)}
            onOpenItem={(id) => setSheet({ kind: "item", id })}
            onUndismiss={(item) => void changeItem(item, { reorderDismissed: false }, `${item.name} is back on the list`)}
          />
        )}

        {loaded &&
          tab === "history" &&
          (days.length === 0 ? (
            <p className={styles.empty}>Everything that comes in, goes out or is counted shows here, newest first.</p>
          ) : (
            days.map((group) => (
              <section key={group.day} className={styles.group}>
                <h2 className={styles.groupTitle}>
                  {group.day} <span>{group.entries.length}</span>
                </h2>
                {group.entries.map((entry) => (
                  <article key={entry.id} className={site.entry}>
                    <EntryLine entry={entry} item={byId.get(entry.itemId)} showName isAdmin={isAdmin} />
                    <EntryPhoto url={entry.photoUrl} onOpen={setLightbox} />
                    {canUndo(entry) && (
                      <button
                        type="button"
                        className={armed === entry.id ? styles.dangerArmed : site.entryUndo}
                        onClick={() => (armed === entry.id ? void undo(entry.id) : setArmed(entry.id))}
                      >
                        {armed === entry.id ? "Tap again" : isAdmin ? "Remove" : "Undo"}
                      </button>
                    )}
                  </article>
                ))}
              </section>
            ))
          ))}
      </main>

      {sheet?.kind === "item" && current && (
        <ItemSheet
          key={current.id}
          item={current}
          me={me}
          recent={history.filter((e) => e.itemId === current.id)}
          onClose={() => setSheet(null)}
          onMove={(move) => setSheet({ kind: "move", id: current.id, move })}
          onEdit={() => setSheet({ kind: "edit", id: current.id })}
          onUndo={undo}
          onPhoto={(item) => {
            applyItem(item);
            showToast({ text: "Photo saved" });
          }}
          onOpenPhoto={setLightbox}
          shopLine={lineFor("item", current.id)}
          onShop={() => {
            const line = lineFor("item", current.id);
            setSheet(line ? { kind: "buy", key: line.key } : { kind: "addBuy", itemId: current.id });
          }}
        />
      )}
      {sheet?.kind === "move" && current && (
        <MoveSheet
          key={`${current.id}-${sheet.move}`}
          item={current}
          move={sheet.move}
          workers={workers}
          workersFailed={workersFailed}
          onRetryWorkers={retryWorkers}
          recent={recentWorkers}
          onClose={() => setSheet({ kind: "item", id: current.id })}
          onSaved={(item, entry) => {
            applyItem(item, entry);
            setSheet(null);
            const what =
              entry.kind === "count" ? `Counted ${current.name}: ${qtyUnit(entry.qty, current.unit)}` : `${MOVE_DONE[sheet.move]}: ${qtyUnit(entry.qty, current.unit)} ${current.name}`;
            const gap = entry.kind === "count" && entry.diff ? ` · ${counted(entry.diff, current.unit)}` : "";
            showToast({ text: what + gap, onUndo: () => void undo(entry.id) });
          }}
          onSignedOut={() => setSignedOut(true)}
        />
      )}
      {sheet?.kind === "new" && (
        <NewItemSheet
          items={items}
          tools={tools}
          onClose={() => setSheet(null)}
          onSaved={(item) => {
            applyItem(item);
            setSheet(null);
            setSearch("");
            showToast({ text: `Added ${item.name}: ${qtyUnit(item.level, item.unit)}` });
          }}
          onSame={(answer, n) => sameDone(answer, "item", n)}
        />
      )}
      {sheet?.kind === "edit" && current && isAdmin && (
        <EditItemSheet
          key={current.id}
          item={current}
          onDeleted={(item) => {
            removeItem(item);
            if (sheet.back) setSheet({ kind: "toCheck" });
          }}
          onClose={() => setSheet(sheet.back ? { kind: "toCheck" } : { kind: "item", id: current.id })}
          onSaved={(item) => {
            applyItem(item);
            setSheet(sheet.back ? { kind: "toCheck" } : item.stocked ? { kind: "item", id: item.id } : null);
            showToast({ text: sheet.back ? `${item.name}: checked` : item.stocked ? "Saved" : `${item.name} is no longer kept in the store` });
          }}
          onSwitched={(tool) => {
            localAt.current = Date.now();
            setItems((list) => list.filter((i) => i.id !== current.id));
            setHistory((list) => list.filter((e) => e.itemId !== current.id));
            applyTool(tool);
            setTab("tools");
            setSheet(sheet.back ? { kind: "toCheck" } : { kind: "tool", toolId: tool.id });
            showToast({ text: `${tool.name} is a tool now` });
            // Its shopping lines, and what might be a double of it, as the server has them now.
            void refresh();
          }}
        />
      )}

      {sheet?.kind === "tool" && currentTool && (
        <ToolSheet
          key={currentTool.id}
          tool={currentTool}
          me={me}
          outs={toolOuts}
          repairs={repairs}
          onReport={() => setSheet({ kind: "report", toolId: currentTool.id })}
          onOpenRepair={(id) => setSheet({ kind: "repair", id, back: currentTool.id })}
          onClose={() => setSheet(null)}
          onTakeOut={() => setSheet({ kind: "takeOut", first: currentTool.id, back: currentTool.id })}
          onReturn={(outIds) => setSheet({ kind: "return", outIds, back: currentTool.id })}
          onEdit={() => setSheet({ kind: "editTool", toolId: currentTool.id })}
          onPhoto={(tool) => {
            applyTool(tool);
            showToast({ text: "Photo saved" });
          }}
          onChanged={(tool, text) => {
            applyTool(tool);
            showToast({ text });
            void refresh();
          }}
          onLost={(out) => void markLost(out)}
          onOpenPhoto={setLightbox}
          onUndoOut={(out) => void undoOut(out)}
          onUndoReturn={(out, key) => void undoReturn(out, key)}
          shopLine={lineFor("tool", currentTool.id)}
          onShop={() => {
            const line = lineFor("tool", currentTool.id);
            setSheet(line ? { kind: "buy", key: line.key } : { kind: "addBuy", toolId: currentTool.id });
          }}
        />
      )}
      {sheet?.kind === "takeOut" && (
        <TakeOutSheet
          tools={tools}
          outs={toolOuts}
          repairs={repairs}
          workers={workers}
          workersFailed={workersFailed}
          onRetryWorkers={retryWorkers}
          recent={recentWorkers}
          first={sheet.first}
          onClose={() => setSheet(sheet.back ? { kind: "tool", toolId: sheet.back } : null)}
          onSaved={(outs) => {
            applyOuts(outs);
            setSheet(null);
            setTab("tools");
            const n = outs.reduce((sum, o) => sum + o.qty, 0);
            showToast({
              text: `Taken out: ${n} ${toolWord(n)} with ${outs[0]?.person ?? ""}`,
              onUndo: async () => {
                for (const o of outs) await undoOut(o);
              },
            });
          }}
          onSignedOut={() => setSignedOut(true)}
        />
      )}
      {sheet?.kind === "return" && (
        <ReturnSheet
          key={sheet.outIds.join()}
          lines={toolOuts.filter((o) => sheet.outIds.includes(o.id) && !o.closedAt && stillOut(o) > 0)}
          name={toolName}
          conditionOf={(id) => toolById.get(id)?.condition ?? null}
          onClose={() => setSheet(sheet.back ? { kind: "tool", toolId: sheet.back } : null)}
          onSaved={(outs, changedTools, toolRepairs) => {
            applyOuts(outs);
            for (const tool of changedTools) applyTool(tool);
            applyRepairs(toolRepairs, { tools: changedTools.map((t) => t.id) });
            setSheet(sheet.back ? { kind: "tool", toolId: sheet.back } : null);
            // What this phone just recorded: the newest return on each.
            const made = outs.map((o) => ({ out: o, ret: o.returns[o.returns.length - 1] })).filter((m) => m.ret);
            const n = made.reduce((sum, m) => sum + m.ret.qty, 0);
            showToast({
              text: `Back: ${n} ${toolWord(n)}`,
              onUndo: async () => {
                for (const m of made) await undoReturn(m.out, m.ret.key);
              },
            });
          }}
          onSignedOut={() => setSignedOut(true)}
        />
      )}
      {sheet?.kind === "newTool" && (
        <NewToolSheet
          tools={tools}
          items={items}
          onClose={() => setSheet(null)}
          onSaved={(tool) => {
            applyTool(tool);
            setSheet(null);
            showToast({ text: `Added ${tool.name}: ${tool.count}` });
          }}
          onSame={(answer, n) => sameDone(answer, "tool", n)}
        />
      )}
      {sheet?.kind === "editTool" && currentTool && isAdmin && (
        <EditToolSheet
          key={currentTool.id}
          tool={currentTool}
          outNow={outByTool(toolOuts).get(currentTool.id) ?? 0}
          onDeleted={(tool) => {
            removeTool(tool);
            if (sheet.back) setSheet({ kind: "toCheck" });
          }}
          onClose={() => setSheet(sheet.back ? { kind: "toCheck" } : { kind: "tool", toolId: currentTool.id })}
          onSaved={(tool) => {
            applyTool(tool);
            setSheet(sheet.back ? { kind: "toCheck" } : tool.retired ? null : { kind: "tool", toolId: tool.id });
            showToast({ text: sheet.back ? `${tool.name}: checked` : tool.retired ? `${tool.name}: not used any more` : "Saved" });
          }}
          onSwitched={(item) => {
            localAt.current = Date.now();
            setTools((list) => list.filter((t) => t.id !== currentTool.id));
            setToolOuts((list) => list.filter((o) => o.toolId !== currentTool.id));
            setRepairs((list) => list.filter((r) => r.toolId !== currentTool.id));
            applyItem(item);
            setTab("stock");
            setSheet(sheet.back ? { kind: "toCheck" } : { kind: "item", id: item.id });
            showToast({ text: `${item.name} is a material now` });
            void refresh();
          }}
        />
      )}
      {currentRepair && (
        <RepairSheet
          key={currentRepair.id}
          repair={currentRepair}
          tool={toolById.get(currentRepair.toolId) ?? null}
          me={me}
          onClose={() => setSheet(repairBack ? { kind: "tool", toolId: repairBack } : null)}
          onSaved={(saved, tool, text) => {
            if (saved) applyRepairs([saved]);
            applyTool(tool);
            setSheet(repairBack ? { kind: "tool", toolId: repairBack } : null);
            showToast({ text });
          }}
          onDeleted={(id, tool) => {
            applyRepairs([], { removed: id });
            applyTool(tool);
            setSheet(repairBack ? { kind: "tool", toolId: repairBack } : null);
            showToast({ text: "Taken off the repair list" });
          }}
          onOpenPhoto={setLightbox}
        />
      )}
      {reportTool && (
        <ReportSheet
          key={reportTool.id}
          tool={reportTool}
          onRepair={repairs.filter((r) => r.toolId === reportTool.id && (r.state === "waiting" || r.state === "away")).reduce((n, r) => n + r.qty, 0)}
          onClose={() => setSheet({ kind: "tool", toolId: reportTool.id })}
          onSaved={(repair, saved) => {
            applyRepairs([repair]);
            applyTool(saved);
            setSheet({ kind: "tool", toolId: reportTool.id });
            showToast({ text: `On the repair list: ${repair.qty > 1 ? `${repair.qty} x ` : ""}${reportTool.name}` });
          }}
        />
      )}
      {sheet?.kind === "toCheck" && isAdmin && (
        <ToCheckSheet
          items={items}
          tools={tools}
          onClose={() => setSheet(null)}
          onItem={(item) => {
            applyItem(item);
            showToast({ text: `${item.name}: checked` });
          }}
          onTool={(tool) => {
            applyTool(tool);
            showToast({ text: `${tool.name}: checked` });
          }}
          onChangeItem={(item) => setSheet({ kind: "edit", id: item.id, back: "toCheck" })}
          onChangeTool={(tool) => setSheet({ kind: "editTool", toolId: tool.id, back: "toCheck" })}
          onDeletedItem={(item) => {
            removeItem(item);
            setSheet({ kind: "toCheck" });
          }}
          onDeletedTool={(tool) => {
            removeTool(tool);
            setSheet({ kind: "toCheck" });
          }}
          onTogether={(from, into) =>
            setSheet({ kind: "together", from: from.type, fromId: from.type === "item" ? from.item.id : from.tool.id, into: into.type, intoId: into.type === "item" ? into.item.id : into.tool.id })
          }
        />
      )}
      {sheet?.kind === "together" && isAdmin && togetherFrom && togetherInto && (
        <TogetherSheet
          key={`${sheet.fromId}:${sheet.intoId}`}
          from={togetherFrom}
          into={togetherInto}
          onClose={() => setSheet({ kind: "toCheck" })}
          onDone={(kept) => {
            localAt.current = Date.now();
            const fromId = sheet.fromId;
            if (kept.type === "item") {
              setItems((list) => list.filter((i) => i.id !== fromId));
              setHistory((list) => list.map((e) => (e.itemId === fromId ? { ...e, itemId: kept.item.id } : e)));
              setBuys((list) => list.map((b) => (b.itemId === fromId ? { ...b, itemId: kept.item.id } : b)));
              applyItem(kept.item);
            } else {
              setTools((list) => list.filter((t) => t.id !== fromId));
              setToolOuts((list) => list.map((o) => (o.toolId === fromId ? { ...o, toolId: kept.tool.id } : o)));
              setRepairs((list) => list.map((r) => (r.toolId === fromId ? { ...r, toolId: kept.tool.id } : r)));
              setBuys((list) => list.map((b) => (b.toolId === fromId ? { ...b, toolId: kept.tool.id } : b)));
              applyTool(kept.tool);
            }
            setSheet({ kind: "toCheck" });
            showToast({ text: `Put together: ${kept.type === "item" ? `${kept.item.name}, ${qtyUnit(kept.item.level, kept.item.unit)}` : `${kept.tool.name}, ${kept.tool.count}`}` });
            void refresh();
          }}
        />
      )}
      {buyLine && (
        <BuySheet
          key={buyLine.key}
          me={me}
          line={buyLine}
          busy={buyBusy === buyLine.key}
          onClose={() => setSheet(null)}
          onGot={async () => {
            if (await setLineGot({ kind: buyLine.kind, key: buyLine.key, name: lineName(buyLine) }, true)) setSheet(null);
          }}
          onBack={() => void setLineGot({ kind: buyLine.kind, key: buyLine.key, name: lineName(buyLine) }, false)}
          onChange={() => setSheet({ kind: "editBuy", id: buyLine.key })}
          onDeleted={(id) => {
            applyBuy(null, id);
            setSheet(null);
            showToast({ text: `Taken off the list: ${lineName(buyLine)}` });
          }}
          onDismiss={(item) => {
            setSheet(null);
            void changeItem(item, { reorderDismissed: true }, `${item.name}: no reorder this time`);
          }}
          onEditItem={(id) => setSheet({ kind: "edit", id })}
          onOpenItem={(id) => setSheet({ kind: "item", id })}
          onOpenTool={(toolId) => setSheet({ kind: "tool", toolId })}
          onOpenPhoto={setLightbox}
        />
      )}
      {(sheet?.kind === "addBuy" || editBuy) && (
        <AddBuySheet
          key={editBuy ? editBuy.id : "new"}
          me={me}
          items={items}
          tools={tools}
          lines={lines}
          editing={editBuy ?? undefined}
          firstItem={sheet?.kind === "addBuy" && sheet.itemId ? byId.get(sheet.itemId) : undefined}
          firstTool={sheet?.kind === "addBuy" && sheet.toolId ? toolById.get(sheet.toolId) : undefined}
          onClose={() => setSheet(editBuy ? { kind: "buy", key: editBuy.id } : null)}
          onSaved={(buy) => {
            applyBuy(buy);
            setSheet(null);
            setTab("buy");
            const qty = buyQty(buy.qty, buy.unit);
            showToast({ text: editBuy ? `Saved: ${buy.name}` : `On the list: ${qty ? `${qty} ` : ""}${buy.name}` });
          }}
          onOpenLine={(key) => setSheet({ kind: "buy", key })}
        />
      )}
      {sheet?.kind === "deliveries" && (
        <DeliveriesSheet
          expected={expected}
          today={ghanaDay()}
          onClose={() => setSheet(null)}
          onOther={() => setSheet({ kind: "walkin" })}
          onDone={(next, text) => {
            applyStore(next);
            showToast({ text });
          }}
        />
      )}
      {sheet?.kind === "walkin" && (
        <WalkInSheet
          me={me}
          items={items}
          onClose={() => setSheet(expected.length ? { kind: "deliveries" } : null)}
          onDone={(next, text) => {
            applyStore(next);
            setSheet(null);
            showToast({ text });
          }}
        />
      )}
      {sheet?.kind === "check" && (
        <CheckSheet
          kind={sheet.check}
          outs={toolOuts}
          name={toolName}
          onClose={() => setSheet(null)}
          onSaved={(check, n) => {
            applyCheck(check);
            setSheet(null);
            showToast({
              text: `Store room ${check.kind === "open" ? "open" : "closed"} at ${time(check.at)}: ${n} ${n === 1 ? "photo" : "photos"}`,
              onUndo: () => void undoCheck(check),
            });
          }}
          onSignedOut={() => setSignedOut(true)}
        />
      )}
      {sheet?.kind === "days" && (
        <DaysSheet
          me={me}
          checks={allChecks}
          older={olderState}
          onOlder={() => void loadOlderChecks()}
          onClose={() => setSheet(null)}
          onUndo={(check) => void undoCheck(check)}
          onOpenPhoto={setLightbox}
        />
      )}

      {menuOpen && <SiteMenu me={me} onClose={() => setMenuOpen(false)} onRefresh={() => void refresh()} onLogins={() => setAccessOpen(true)} />}
      {accessOpen && <AccessSheet onClose={() => setAccessOpen(false)} />}

      {lightbox && (
        <div className={styles.lightbox} onClick={() => setLightbox(null)} role="dialog" aria-label="Photo">
          {/* eslint-disable-next-line @next/next/no-img-element -- full-size view from the image store */}
          <img src={photoAt(lightbox, 2000)} alt="" />
          <div className={styles.lightboxBar}>
            <a href={lightbox} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
              Full size
            </a>
            <button type="button" onClick={() => setLightbox(null)}>
              Close
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className={`${styles.toast} ${toast.tone === "error" ? styles.toastError : ""}`} role="status">
          <span>{toast.text}</span>
          {toast.onUndo && (
            <button
              type="button"
              onClick={() => {
                toast.onUndo?.();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </>
  );
}

/* ---------- one item: its stock, its photo, what to do with it, its history ---------- */

function ItemSheet({
  item,
  me,
  recent,
  onClose,
  onMove,
  onEdit,
  onUndo,
  onPhoto,
  onOpenPhoto,
  shopLine,
  onShop,
}: {
  item: StoreItem;
  me: TodoMe;
  /** What already loaded for this item: shown at once while the whole history comes. */
  recent: StoreEntry[];
  onClose: () => void;
  onMove: (move: MoveKind) => void;
  onEdit: () => void;
  onUndo: (id: string) => Promise<void>;
  onPhoto: (item: StoreItem) => void;
  onOpenPhoto: (url: string) => void;
  /** Its line on the shopping list, if it's on it. */
  shopLine: BuyLine | undefined;
  /** Onto the shopping list (or its line there). */
  onShop: () => void;
}) {
  const isAdmin = me.kind === "admin";
  const [full, setFull] = useState<StoreEntry[] | null>(null);
  const [error, setError] = useState("");
  const [armed, setArmed] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const level = item.level;
  const entries = full ?? recent;

  // The whole history of this item; asked again whenever its stock changes on screen.
  useEffect(() => {
    let live = true;
    fetch(`/api/store/items/${item.id}`, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || "Couldn't load everything that moved. Check your signal.");
        if (live) setFull(data.history as StoreEntry[]);
      })
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [item.id, level]);

  const gaps = useMemo(() => {
    let missing = 0;
    let extra = 0;
    for (const e of entries) {
      if (e.kind !== "count" || e.opening || !e.diff) continue;
      if (e.diff < 0) missing -= e.diff;
      else extra += e.diff;
    }
    return { missing, extra };
  }, [entries]);

  // A new photo of the stock: upload, then put it on the item.
  const { start, landed, clear } = useUploadSlot("/api/store/photo");
  const newPhoto = async (file: File) => {
    setPhotoBusy(true);
    setError("");
    start(file);
    try {
      const stored = await landed();
      if (!stored) throw new Error("The photo didn't upload. Try again.");
      const { item: saved } = await send<{ item: StoreItem }>(`/api/store/items/${item.id}`, "PATCH", { photoId: stored.id });
      clear(true);
      onPhoto(saved);
    } catch (e) {
      clear();
      setError(errorText(e));
    } finally {
      setPhotoBusy(false);
    }
  };
  const pickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void newPhoto(file);
  };

  return (
    <div className={styles.sheetBackdrop} onClick={onClose}>
      <div className={`${styles.sheet} ${site.sheetTall}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={item.name}>
        <div className={site.itemHead}>
          <h2 className={styles.sheetTitle}>{item.name}</h2>
          {isAdmin && (
            <button type="button" className={styles.linkButton} onClick={onEdit}>
              Change
            </button>
          )}
        </div>
        <div className={site.itemPhotoRow}>
          {item.photoUrl ? (
            <button type="button" className={site.itemPhoto} onClick={() => onOpenPhoto(item.photoUrl!)} aria-label="Open the photo">
              {/* eslint-disable-next-line @next/next/no-img-element -- a resized copy from the image store */}
              <img src={photoAt(item.photoUrl, 240)} alt="" />
            </button>
          ) : (
            <label htmlFor="store-item-camera" className={site.itemPhotoAdd} role="button" tabIndex={0}>
              <CameraIcon />
              {photoBusy ? "Saving…" : "Add photo"}
            </label>
          )}
          <div>
            <p className={item.level < 0 ? site.bigLevelBad : atReorderPoint(item) ? site.bigLevelLow : site.bigLevel}>
              {fmtQty(item.level)} <small>{item.unit}</small>
            </p>
            <p className={styles.sheetNote}>
              {tradeOfItem(item) !== "all" ? `For the ${TRADE_NAMES[tradeOfItem(item)].toLowerCase()} · ` : ""}In the store by the record.
            </p>
            {item.photoUrl && (
              <label htmlFor="store-item-camera" className={styles.linkButton} role="button" tabIndex={0}>
                {photoBusy ? "Saving the photo…" : "New photo"}
              </label>
            )}
          </div>
        </div>
        <input id="store-item-camera" data-picker="store-item-camera" className={styles.hiddenInput} type="file" accept="image/*" capture="environment" onChange={pickPhoto} />
        <p className={styles.sheetNote}>
          {item.level < 0
            ? "Below zero: more went out than came in. A purchase may not be logged yet, or count it."
            : item.low !== null
              ? `Reorder when down to ${qtyUnit(item.low, item.unit)}${item.reorderQty ? `, order ${qtyUnit(item.reorderQty, item.unit)}` : ""}.`
              : isAdmin
                ? "No reorder point yet: tap Change to set one."
                : ""}
          {!item.stocked && " Not kept in the store."}
        </p>
        {(gaps.missing > 0 || gaps.extra > 0) && (
          <p className={gaps.missing > 0 ? site.gapBad : site.gapOdd}>
            Counts so far: {gaps.missing > 0 ? `${qtyUnit(gaps.missing, item.unit)} missing` : ""}
            {gaps.missing > 0 && gaps.extra > 0 ? ", " : ""}
            {gaps.extra > 0 ? `${qtyUnit(gaps.extra, item.unit)} more than the record` : ""}
          </p>
        )}

        <button type="button" className={site.bigAction} onClick={() => onMove("out")}>
          Take out
        </button>
        <div className={site.actionRow}>
          <button type="button" onClick={() => onMove("back")}>
            Brought back
          </button>
          <button type="button" onClick={() => onMove("count")}>
            Count
          </button>
          {isAdmin && (
            <button type="button" onClick={() => onMove("in")}>
              Add stock
            </button>
          )}
        </div>
        <ShopButton line={shopLine} onShop={onShop} />

        <p className={styles.label}>What moved</p>
        {error && <p className={styles.sheetError}>{error}</p>}
        {entries.length === 0 ? (
          <p className={styles.sheetNote}>{full === null && !error ? "Loading…" : "Nothing yet."}</p>
        ) : (
          <div className={site.sheetEntries}>
            {entries.map((entry) => (
              <article key={entry.id} className={site.entry}>
                <div className={site.entryDate}>{new Date(entry.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</div>
                <EntryLine entry={entry} item={item} showName={false} isAdmin={isAdmin} />
                <EntryPhoto url={entry.photoUrl} onOpen={onOpenPhoto} />
                {entry.kind !== "bought" && (isAdmin || (entry.mine && minutesSince(entry.at) < UNDO_MINUTES)) && (
                  <button
                    type="button"
                    className={armed === entry.id ? styles.dangerArmed : site.entryUndo}
                    onClick={() => (armed === entry.id ? void onUndo(entry.id) : setArmed(entry.id))}
                  >
                    {armed === entry.id ? "Tap again" : isAdmin ? "Remove" : "Undo"}
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
        <button type="button" className={styles.sheetCancel} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/* ---------- take out / bring back / add / count ---------- */

function MoveSheet({
  item,
  move,
  workers,
  workersFailed,
  onRetryWorkers,
  recent,
  onClose,
  onSaved,
  onSignedOut,
}: {
  item: StoreItem;
  move: MoveKind;
  /** The roll call's workers, to pick who took it or brought it back (null while on its way). */
  workers: StoreWorker[] | null;
  workersFailed: boolean;
  onRetryWorkers: () => void;
  /** Workers picked lately (ids), offered as buttons. */
  recent: string[];
  onClose: () => void;
  onSaved: (item: StoreItem, entry: StoreEntry) => void;
  onSignedOut: () => void;
}) {
  const counting = move === "count";
  const moving = move === "out" || move === "back";
  // Niko, 23 Oct 2026: stock going out always with a photo (taken there and then); anything else may have one.
  const photoNeeded = move === "out";
  const [qty, setQty] = useState(1);
  const [countText, setCountText] = useState("");
  const [floor, setFloor] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { slot, start, clear, settled } = useUploadSlot("/api/store/photo");

  const countValue = countText.trim() === "" ? NaN : Number(countText);
  const diff = Number.isFinite(countValue) ? Math.round((countValue - item.level) * 1000) / 1000 : null;

  const save = async () => {
    setError("");
    if (counting && !(Number.isFinite(countValue) && countValue >= 0)) {
      setError("Type how many are there (0 if none).");
      return;
    }
    if (photoNeeded && !slot) {
      setError("Take a photo of what's going out first.");
      return;
    }
    setSaving(true);
    try {
      const photo = slot ? await settled() : null;
      if (slot && !photo) {
        setError("The photo didn't upload. Take it again.");
        return;
      }
      const { item: after, entry } = await send<{ item: StoreItem; entry: StoreEntry }>("/api/store", "POST", {
        kind: move,
        itemId: item.id,
        qty: counting ? countValue : qty,
        floor,
        workerId: moving ? who : null,
        note: note.trim(),
        photoId: photo?.id ?? null,
      });
      clear(true);
      onSaved(after, entry);
    } catch (e) {
      if ((e as { status?: number }).status === 401) onSignedOut();
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label={`${MOVE_TITLE[move]}: ${item.name}`}>
        <h2 className={styles.sheetTitle}>
          {MOVE_TITLE[move]}: {item.name}
        </h2>
        <p className={styles.sheetNote}>
          By the record there {item.level === 1 ? "is" : "are"} {qtyUnit(item.level, item.unit)} in the store.
        </p>

        <PhotoField
          idBase="store-move"
          slot={slot}
          onPick={start}
          onClear={() => clear()}
          required={photoNeeded}
          cameraOnly={photoNeeded}
          label={photoNeeded ? "Photo of what's going out" : counting ? "Photo of the shelf (optional)" : "Photo (optional)"}
        />

        {counting ? (
          <>
            <label className={styles.label} htmlFor="store-count">
              How many are on the shelf?
            </label>
            <input
              id="store-count"
              className={`${styles.input} ${site.countInput}`}
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              value={countText}
              onChange={(e) => setCountText(e.target.value)}
              placeholder={fmtQty(Math.max(0, item.level))}
            />
            {diff !== null && <p className={diff < 0 ? site.gapBad : diff > 0 ? site.gapOdd : site.gapGood}>{counted(diff, item.unit)}</p>}
          </>
        ) : (
          <>
            <span className={styles.label}>How many?</span>
            <QtyPicker id="store-qty" value={qty} onChange={setQty} unit={item.unit} />
            {move === "out" && qty > item.level && item.level >= 0 && (
              <p className={site.gapOdd}>That&rsquo;s more than the record says is there. Save it anyway if it&rsquo;s right.</p>
            )}
          </>
        )}

        {moving && (
          <>
            <span className={styles.label}>{move === "out" ? "Where is it going?" : "From where?"}</span>
            <div className={styles.chips}>
              {FLOORS.map((f) => (
                <button key={f} type="button" className={floor === f ? styles.chipOn : styles.chip} aria-pressed={floor === f} onClick={() => setFloor(floor === f ? null : f)}>
                  {f}
                </button>
              ))}
            </div>
            <WorkerPick
              id="store-person"
              label={move === "out" ? "Who took it?" : "Who brought it back?"}
              workers={workers}
              failed={workersFailed}
              onRetry={onRetryWorkers}
              value={who}
              onChange={setWho}
              recent={recent}
              optional
            />
          </>
        )}

        <label className={styles.label} htmlFor="store-note">
          {move === "in" ? "Where it came from" : "Note (optional)"}
        </label>
        <input
          id="store-note"
          className={styles.input}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={MAX_MOVE_NOTE}
          autoComplete="off"
          placeholder={move === "in" ? "e.g. Bought before the store was set up" : move === "count" ? "e.g. 2 bags hard, set aside" : "e.g. For the 3rd floor columns"}
        />

        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons}>
          <button
            type="button"
            className={styles.sheetCancel}
            onClick={() => {
              clear();
              onClose();
            }}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className={styles.sheetSave}
            onClick={() => void save()}
            disabled={saving || (counting && countText.trim() === "") || (photoNeeded && !slot)}
          >
            {saving
              ? "Saving…"
              : photoNeeded && !slot
                ? "Take the photo first"
                : counting
                  ? "Save the count"
                  : `${MOVE_TITLE[move]} ${qtyUnit(qty, item.unit)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- something new on the shelves ---------- */

function NewItemSheet({
  items,
  tools,
  onClose,
  onSaved,
  onSame,
}: {
  items: StoreItem[];
  tools: StoreTool[];
  onClose: () => void;
  onSaved: (item: StoreItem) => void;
  /** "Yes, it's this one" (it was on the list already): nothing new added. */
  onSame: (answer: SameAnswer, count: number) => void;
}) {
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("pcs");
  const [count, setCount] = useState("");
  const [stage, setStage] = useState<"checking" | "saving" | null>(null);
  const [error, setError] = useState("");
  const { slot, start, clear, settled, landed } = useUploadSlot("/api/store/photo");
  const clash = items.find((i) => i.name.toLowerCase() === name.trim().replace(/\s+/g, " ").toLowerCase());
  const [picked, setPicked] = useState<StoreCategory | null>(null);
  const category = picked ?? guessCategory(name);
  const [pickedTrade, setPickedTrade] = useState<Trade | null>(null);
  const trade = pickedTrade ?? guessItemTrade(name, category);
  // The double check (StoreDoubles.tsx): asked as soon as there's a name and the photo is in, so it's ready by "Add".
  const look = useDoubleCheck("item");
  const typed = useRef("");
  const photoIn = slot?.state === "ready" ? (slot.id ?? null) : null;
  useEffect(() => {
    if (photoIn && typed.current.trim().length >= 2) void look(typed.current, photoIn);
  }, [photoIn, look]);
  const [ask, setAsk] = useState<StoreDouble[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const add = async (doubles: StoreDouble[] | undefined) => {
    const photo = slot ? await settled() : null;
    if (slot && !photo) throw new Error("The photo didn't upload. Take it again, or remove it.");
    const { item } = await send<{ item: StoreItem }>("/api/store/items", "POST", {
      name: name.trim(),
      unit: unit.trim() || "pcs",
      count: Number(count),
      photoId: photo?.id ?? null,
      category,
      trade,
      ...(doubles ? { doubles } : {}),
    });
    clear(true);
    onSaved(item);
  };

  const save = async () => {
    setError("");
    if (!name.trim()) return setError("Type what it is, e.g. Cement 50kg.");
    if (count.trim() === "" || !(Number(count) >= 0)) return setError("Type how many are there now (0 if none).");
    setStage("checking");
    try {
      // Is it on the list already? With the photo once it's in (a short wait for it), else by the name.
      const photoId = slot ? ((await Promise.race([landed(), new Promise<null>((r) => setTimeout(() => r(null), 12_000))]))?.id ?? null) : null;
      const doubles = await look(name, photoId);
      const shown = (doubles ?? []).filter((d) => findEntry(d, items, tools));
      if (shown.length) return setAsk(shown);
      setStage("saving");
      // No look (no signal for it, an error): added without; the office's look does it later.
      await add(doubles === null ? undefined : []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStage(null);
    }
  };
  const addAnyway = async () => {
    setBusy("new");
    setError("");
    try {
      await add(ask ?? []);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const same = async (d: StoreDouble) => {
    setBusy(d.id);
    setError("");
    try {
      const photo = slot ? await settled() : null;
      const answer = await send<SameAnswer>("/api/store/doubles/same", "POST", {
        into: { kind: d.kind, id: d.id },
        kind: "item",
        name: name.trim(),
        count: Number(count),
        unit: unit.trim() || "pcs",
        photoId: photo?.id ?? null,
      });
      clear(answer.photoUsed);
      onSame(answer, Number(count));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (ask) {
    return (
      <div className={styles.sheetBackdrop}>
        <div className={styles.sheet} role="dialog" aria-label="New item in the store">
          <DoubleAsk
            adding={{ name: name.trim(), detail: `${qtyUnit(Number(count), unit.trim() || "pcs")} · material`, photo: slot?.url ?? slot?.preview ?? null }}
            doubles={ask}
            items={items}
            tools={tools}
            busy={busy}
            error={error}
            onSame={(d) => void same(d)}
            onNew={() => void addAnyway()}
            onBack={() => {
              setAsk(null);
              setError("");
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label="New item in the store">
        <h2 className={styles.sheetTitle}>New item in the store</h2>
        <label className={styles.label} htmlFor="store-new-name">
          What is it?
        </label>
        <input
          id="store-new-name"
          className={styles.input}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            typed.current = e.target.value;
          }}
          onBlur={() => {
            // A photo on its way: the look waits for it (above).
            if (name.trim().length >= 2 && slot?.state !== "uploading") void look(name, photoIn);
          }}
          maxLength={MAX_ITEM_NAME}
          autoComplete="off"
          autoCapitalize="sentences"
          placeholder="e.g. Cement 50kg"
        />
        {clash && <p className={site.gapOdd}>&ldquo;{clash.name}&rdquo; is already in the store: find it in the list and count it there.</p>}
        <CategoryChips value={category} onChange={setPicked} />
        <TradeChips value={trade} onChange={setPickedTrade} />
        <PhotoField idBase="store-new" slot={slot} onPick={start} onClear={() => clear()} label="Photo of the stock (optional)" />
        <span className={styles.label}>Counted in</span>
        <UnitPicker id="store-new-unit" value={unit} onChange={setUnit} />
        <label className={styles.label} htmlFor="store-new-count">
          How many are there now?
        </label>
        <input
          id="store-new-count"
          className={`${styles.input} ${site.countInput}`}
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          value={count}
          onChange={(e) => setCount(e.target.value)}
          placeholder="e.g. 20"
        />
        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons}>
          <button
            type="button"
            className={styles.sheetCancel}
            onClick={() => {
              clear();
              onClose();
            }}
            disabled={!!stage}
          >
            Cancel
          </button>
          <button type="button" className={styles.sheetSave} onClick={() => void save()} disabled={!!stage || !!clash}>
            {stage === "checking" ? "Checking the list…" : stage === "saving" ? "Saving…" : "Add to the store"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- the office: change an item ---------- */

function EditItemSheet({
  item,
  onClose,
  onSaved,
  onDeleted,
  onSwitched,
}: {
  item: StoreItem;
  onClose: () => void;
  onSaved: (item: StoreItem) => void;
  /** Deleted outright (Niko, 3 Nov 2026: "Let me delete things outright but only me as admin"). */
  onDeleted: (item: StoreItem) => void;
  /** It's a tool, not a material: on the tool list now (6 Nov 2026, StoreSwitch.tsx). */
  onSwitched: (tool: StoreTool) => void;
}) {
  const [name, setName] = useState(item.name);
  const [unit, setUnit] = useState(item.unit);
  const [low, setLow] = useState(item.low === null ? "" : String(item.low));
  const [reorderQty, setReorderQty] = useState(item.reorderQty === null ? "" : String(item.reorderQty));
  const [stocked, setStocked] = useState(item.stocked);
  const [category, setCategory] = useState<StoreCategory>(categoryOf(item));
  const [trade, setTrade] = useState<Trade>(tradeOfItem(item));
  const [saving, setSaving] = useState(false);
  const [armed, setArmed] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setSaving(true);
    setError("");
    try {
      await send(`/api/store/items/${item.id}`, "DELETE");
      onDeleted(item);
    } catch (e) {
      setError(errorText(e));
      setSaving(false);
    }
  };

  const save = async () => {
    setError("");
    setSaving(true);
    try {
      const { item: saved } = await send<{ item: StoreItem }>(`/api/store/items/${item.id}`, "PATCH", {
        name: name.trim(),
        unit: unit.trim() || "pcs",
        category,
        trade,
        low: low.trim() === "" ? null : Number(low),
        reorderQty: reorderQty.trim() === "" ? null : Number(reorderQty),
        stocked,
      });
      onSaved(saved);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} role="dialog" aria-label={`Change ${item.name}`}>
        <h2 className={styles.sheetTitle}>Change {item.name}</h2>
        <label className={styles.label} htmlFor="store-edit-name">
          Name
        </label>
        <input id="store-edit-name" className={styles.input} value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_ITEM_NAME} autoComplete="off" />
        <p className={styles.sheetNote}>Purchases typed with the old name still come here.</p>
        <CategoryChips value={category} onChange={setCategory} />
        <TradeChips value={trade} onChange={setTrade} />
        <span className={styles.label}>Counted in</span>
        <UnitPicker id="store-edit-unit" value={unit} onChange={setUnit} />
        <label className={styles.label} htmlFor="store-edit-low">
          Reorder when down to
        </label>
        <input
          id="store-edit-low"
          className={`${styles.input} ${site.countInput}`}
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          value={low}
          onChange={(e) => setLow(e.target.value)}
          placeholder="No reorder point"
        />
        <label className={styles.label} htmlFor="store-edit-reorder">
          How much to reorder (optional)
        </label>
        <input
          id="store-edit-reorder"
          className={`${styles.input} ${site.countInput}`}
          type="number"
          inputMode="decimal"
          min="0"
          step="any"
          value={reorderQty}
          onChange={(e) => setReorderQty(e.target.value)}
          placeholder={`e.g. 100 ${unit}`}
        />
        <button type="button" className={stocked ? styles.chip : styles.chipOn} aria-pressed={!stocked} onClick={() => setStocked(!stocked)}>
          {stocked ? "Kept in the store" : "Not kept in the store ✓"}
        </button>
        <p className={styles.sheetNote}>
          &ldquo;Not kept in the store&rdquo; is for things used straight away (ready-mix, sand): they leave the stock list, and buying them doesn&rsquo;t add stock
          unless you say so on the expense.
        </p>
        <ToToolBox item={item} disabled={saving} onBusy={setSaving} onSwitched={onSwitched} />
        <button type="button" className={armed ? `${site.deleteItem} ${styles.dangerArmed}` : site.deleteItem} onClick={() => (armed ? void remove() : setArmed(true))} disabled={saving}>
          {armed ? `Tap again: delete ${item.name} and everything recorded for it` : "Delete this item"}
        </button>
        {armed && <p className={styles.sheetNote}>Purchases of it stay in the expenses (no longer counted into the store).</p>}
        {error && <p className={styles.sheetError}>{error}</p>}
        <div className={styles.sheetButtons}>
          <button type="button" className={styles.sheetCancel} onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className={styles.sheetSave} onClick={() => void save()} disabled={saving || !name.trim()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The categories in their order, each with its items (empty ones left out). */
function byCategory(list: StoreItem[]) {
  return STORE_CATEGORIES.map((c) => [c, list.filter((i) => categoryOf(i) === c)] as const).filter(([, l]) => l.length > 0);
}

/** The store room's categories as chips: one is picked (a new item starts on what its name suggests). */
function CategoryChips({ value, onChange }: { value: StoreCategory; onChange: (c: StoreCategory) => void }) {
  return (
    <>
      <span className={styles.label}>Category</span>
      <div className={styles.chips}>
        {STORE_CATEGORIES.map((c) => (
          <button key={c} type="button" className={value === c ? styles.chipOn : styles.chip} aria-pressed={value === c} onClick={() => onChange(c)}>
            {c}
          </button>
        ))}
      </div>
    </>
  );
}
