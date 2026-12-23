import "server-only";

import { unreadCount } from "@/lib/alerts/notify";
import { floorId, SEED_FLOORS } from "@/lib/asbuilt/store";
import { listBuyers } from "@/lib/buyers/payments";
import { cashflowNow } from "@/lib/cashflow/server";
import { filingsTile } from "@/lib/filings/server";
import { nextBooked } from "@/lib/concrete/pours";
import { listConcrete } from "@/lib/concrete/server";
import { daySummary, truckFlags, trucksOn } from "@/lib/concrete/shared";
import { ROLLCALL_SUNDAYS_FROM, rollcallAccess } from "@/lib/rollcall/shared";
import { orderViews } from "@/lib/orders/server";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { client } from "@/lib/sanity/client";
import { BANK_TEXT_PREFIX, BILL_PREFIX, EXPENSE_PREFIX, QBO_HISTORY_ID, QBO_TXN_MONTH_PREFIX, ROLLCALL_PREFIX } from "@/lib/site/ids";
import { steelData } from "@/lib/steel/server";
import { getStore } from "@/lib/store/server";
import { ghanaDay, stillOut } from "@/lib/store/shared";
import { lineName, toBuyLines } from "@/lib/store/shopping";
import { suppliersOwed } from "@/lib/suppliers/server";
import { listTasks } from "@/lib/todo/server";
import { countTags, type TodoMe } from "@/lib/todo/shared";

// The site app's home page (30 Oct 2026): how each part this login opens stands today, in a line or two.
// Each part answers on its own, so one that can't be read leaves the others showing.

export interface SlotCount {
  here: number;
  marked: number;
}

export interface DashboardData {
  /** Today in Ghana, YYYY-MM-DD. */
  today: string;
  /**
   * The site list's jobs (the to-do opens on it); the office's house list counted apart; and (the office) Niko's own
   * list, its own tile: what's left on it, how many urgent, and how many under each tag.
   */
  todo?: { open: number; urgent: number; doneToday: number; house: number; mine?: { open: number; urgent: number; tags: [string, number][] } };
  /** The store room; and its shopping list (its own tile): how many lines to buy, how many needed today, the first few. */
  store?: { toolsOut: number; opened: string | null; closed: string | null; toCheck?: number; toFix: number; atRepairer: number; toBuy: number; buyToday: number; buyNames: string[]; deliveries?: number };
  /** Spent on site this month, and the bank's debits waiting to be completed. */
  expenses?: { monthOut: number; monthCount: number; fromBank: number };
  alerts?: { unread: number };
  rollcall?: { morning: SlotCount; afternoon: SlotCount; closing: SlotCount; onBooks: number; curing: number; checklists: number };
  payday?: { weekStart: string; paid: number; worked: number };
  workers?: { active: number };
  /** Buyers: what they've paid of their prices (US$), and the latest payment. */
  buyers?: { count: number; paidUSD: number; priceUSD: number; last: { date: string | null; name: string; receipt: string | null } | null };
  /** Suppliers: what their open bills still want, how many are open and overdue, the next due (lib/suppliers). */
  suppliers?: { owed: number; open: number; overdue: number; nextDue: string | null; suppliers: number };
  /** Spending: this month and this year, QuickBooks' and the app's own not there yet (lib/spending). */
  spending?: { month: number; year: number; read: string | null };
  /**
   * Concrete trucks: today's (with how many don't add up, and the m³ ordered for today), else the last pour day's; and
   * the next pour booked (its day, m³ ordered, what, mix, order sent or not).
   */
  concrete?: {
    day: string | null;
    trucks: number;
    volume: number;
    flagged: number;
    ordered?: number | null;
    next?: { day: string; volume: number | null; what: string[]; mix: string; sent: boolean } | null;
  };
  /** The as-built record: the floor last worked on, how many of its columns and lift cores are measured, and when it last changed. */
  asbuilt?: { floor: string | null; measured: number; total: number; last: string | null };
  /** Site updates: the last one posted to the website's Construction Progress page (none yet: null). */
  updates?: { last: { date: string; title: string; photos: number } | null };
  /** Steel: the tons bought, installed and in stock; what the steel benders were paid and are owed (below 0: paid ahead); the buys with no tons. */
  steel?: { bought: number; installed: number; stock: number; paid: number; owed: number; unknown: number };
  /** The roll call isn't moved in from its Claude page yet (one tile says so instead of three empty ones). */
  rollcallMoving?: boolean;
  /** The cash flow (lib/cashflow): the money now (null: never typed), the lowest in the weeks ahead, the first day short, the weekly wages counted. */
  cashflow?: { now: number | null; lowest: { amount: number; date: string } | null; short: { date: string; amount: number } | null; weekly: number | null };
  /** Purchase orders still to buy (lib/orders): to order, ordered, their money left, how many late, the next one needed. */
  orders?: { toOrder: number; ordered: number; left: number; late: number; next: { number: string; neededBy: string } | null };
  /** Tax & filings (lib/filings, 21 Nov 2026): the next return, how many are late, the company's set-up still to do. */
  filings?: { next: { title: string; by: string; days: number } | null; late: number; setupLeft: number; setupSoon: number };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** The Monday of a day's week (the roll call's pay week runs Monday to Saturday, and the Sunday before when it's paid with it). */
const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
const settle = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (error) {
    console.error("[dashboard]", error instanceof Error ? error.message : error);
    return undefined;
  }
};

async function todoPart(me: TodoMe, today: string) {
  const tasks = await listTasks(me);
  const site = tasks.filter((t) => (t.list ?? "site") === "site");
  const open = site.filter((t) => t.status !== "done");
  return {
    open: open.length,
    urgent: open.filter((t) => t.urgent).length,
    doneToday: site.filter((t) => t.doneAt && ghanaDay(t.doneAt) === today).length,
    house: tasks.filter((t) => t.list === "house" && t.status !== "done").length,
    ...(me.kind === "admin" ? { mine: minePart(tasks) } : {}),
  };
}

function minePart(tasks: Awaited<ReturnType<typeof listTasks>>) {
  const open = tasks.filter((t) => t.list === "mine" && t.status !== "done");
  return { open: open.length, urgent: open.filter((t) => t.urgent).length, tags: countTags(open) };
}

async function storePart(me: TodoMe, today: string) {
  const store = await getStore(me);
  const checksToday = store.checks.filter((c) => ghanaDay(c.at) === today);
  const at = (kind: string) => checksToday.filter((c) => c.kind === kind).sort((a, b) => a.at.localeCompare(b.at))[0]?.at ?? null;
  const toBuy = toBuyLines(store.items, store.tools, store.buys);
  return {
    toBuy: toBuy.length,
    // Deliveries to tick at the store door (lib/store/deliveries.ts).
    deliveries: (store.expected ?? []).length,
    buyToday: toBuy.filter((l) => l.kind === "buy" && l.buy.urgent).length,
    buyNames: toBuy.slice(0, 4).map(lineName),
    // The office: new things the site logins added, to check.
    ...(me.kind === "admin" ? { toCheck: [...store.items, ...store.tools].filter((x) => x.review).length } : {}),
    toolsOut: store.toolOuts.reduce((n, o) => n + stillOut(o), 0),
    // Tools broken or needing repair: still to send out, and at the repairer.
    toFix: store.repairs.filter((r) => r.state === "waiting").reduce((n, r) => n + r.qty, 0),
    atRepairer: store.repairs.filter((r) => r.state === "away").reduce((n, r) => n + r.qty, 0),
    opened: at("open"),
    closed: at("close"),
  };
}

async function expensesPart(today: string) {
  const from = `${today.slice(0, 7)}-01`;
  // A payment of the company's own taxes isn't spending: that tax is in the prices and wages already.
  return getBuyersClient().fetch<{ monthOut: number | null; monthCount: number; fromBank: number }>(
    `{
      "fromBank": count(*[_type == "bankText" && string::startsWith(_id, $bank) && result == "pending"]),
      "monthOut": math::sum(*[_type == "siteExpense" && string::startsWith(_id, $prefix) && coalesce(kind, "expense") == "expense" && coalesce(forWho, "Site") == "Site" && !defined(taxPaid) && date >= $from].amount),
      "monthCount": count(*[_type == "siteExpense" && string::startsWith(_id, $prefix) && coalesce(kind, "expense") == "expense" && coalesce(forWho, "Site") == "Site" && !defined(taxPaid) && date >= $from])
    }`,
    { prefix: EXPENSE_PREFIX, bank: BANK_TEXT_PREFIX, from }
  ).then((r) => ({ monthOut: r.monthOut ?? 0, monthCount: r.monthCount, fromBank: r.fromBank }));
}

async function rollcallParts(me: TodoMe, today: string): Promise<Pick<DashboardData, "rollcall" | "payday" | "workers" | "rollcallMoving">> {
  const can = rollcallAccess(me.sections);
  const week = mondayOf(today);
  // The pay week's days: Monday to Saturday, and first the Sunday before (from ROLLCALL_SUNDAYS_FROM it's paid with it).
  const sunday = addDays(week, -1);
  const days = [...(sunday >= ROLLCALL_SUNDAYS_FROM ? [sunday] : []), ...[0, 1, 2, 3, 4, 5].map((i) => addDays(week, i))];
  const id = (col: string, key: string) => `${ROLLCALL_PREFIX}${col}--${key}`;
  const rows = await getBuyersClient().fetch<Array<{ col: string; key: string; json: string }>>(
    `*[_type == "rollcallDoc" && string::startsWith(_id, $prefix) && (col in ["workers", "pours"] || _id in $ids)]{ col, key, json }`,
    { prefix: ROLLCALL_PREFIX, ids: [...days, today].map((d) => id("days", d)).concat(id("payments", week)) }
  );
  const docs = rows.map((r) => ({ ...r, data: JSON.parse(r.json) as Obj }));
  if (!docs.some((d) => d.col === "workers")) return { rollcallMoving: true };
  const workers =docs.filter((d) => d.col === "workers").map((d) => ({ id: d.key, active: d.data.active, trade: d.data.trade }));
  const active = workers.filter((w) => w.active !== false);
  const steel = new Set(workers.filter((w) => w.trade === "steel").map((w) => w.id));
  const marksOn = (day: string) => {
    const doc = docs.find((d) => d.col === "days" && d.key === day)?.data;
    return isObj(doc?.marks) ? (doc.marks as Record<string, Obj>) : {};
  };
  const marks = marksOn(today);
  const slot = (s: string): SlotCount => {
    let here = 0;
    let marked = 0;
    for (const m of Object.values(marks)) {
      const x = isObj(m) ? m[s] : null;
      if (isObj(x) && x.s) {
        marked++;
        if (x.s === "in") here++;
      }
    }
    return { here, marked };
  };
  // Curing today: a live pour (not still being checked) whose days include today.
  const pours = docs.filter((d) => d.col === "pours" && !d.data.deleted).map((d) => d.data);
  const curing = pours.filter((p) => {
    if (p.phase === "check" || typeof p.start !== "string") return false;
    const last = addDays(p.start, Math.max(1, Math.round(Number(p.days) || 7)) - 1);
    const end = typeof p.stopped === "string" && p.stopped < last ? p.stopped : last;
    return p.start <= today && today <= end;
  }).length;

  const out: Pick<DashboardData, "rollcall" | "payday" | "workers" | "rollcallMoving"> = {};
  if (can.rollcall) {
    out.rollcall = {
      morning: slot("m"),
      afternoon: slot("a"),
      closing: slot("c"),
      onBooks: active.length,
      curing,
      checklists: pours.filter((p) => p.phase === "check").length,
    };
  }
  if (can.payday) {
    const pay = docs.find((d) => d.col === "payments" && d.key === week)?.data;
    const paid = isObj(pay?.paid) ? Object.entries(pay.paid as Obj).filter(([k, v]) => k !== "machines" && v).length : 0;
    const worked = new Set(days.flatMap((d) => Object.keys(marksOn(d)).filter((wid) => !steel.has(wid))));
    out.payday = { weekStart: week, paid, worked: worked.size };
  }
  if (can.workers) out.workers = { active: active.length };
  return out;
}

async function concretePart(today: string): Promise<NonNullable<DashboardData["concrete"]>> {
  const [{ trucks, days }, next] = await Promise.all([listConcrete(), nextBooked(today)]);
  const day = trucks.some((t) => t.day === today) ? today : (trucks[0]?.day ?? null);
  if (!day) return { day: null, trucks: 0, volume: 0, flagged: 0, ordered: null, next };
  const list = trucksOn(trucks, day);
  const pour = days.find((d) => d.day === day);
  const sum = daySummary(list);
  return { day, trucks: sum.trucks, volume: sum.volume, flagged: list.filter((t) => truckFlags(t, trucks, pour).some((f) => f.tone === "bad")).length, ordered: pour?.volume ?? null, next };
}

/** The as-built record at a glance: one small read (the counts are worked out where the record is kept). */
async function asbuiltPart(): Promise<NonNullable<DashboardData["asbuilt"]>> {
  const taped = `defined(actual) || defined(w) || defined(h) || defined(gx) || defined(gy) || count(edges) > 0`;
  const rows = await getBuyersClient().fetch<Array<{ name: string; order: number; total: number; measured: number; last: string | null }>>(
    `*[_type == "asbuiltFloor" && _id in $ids]{ name, order, "total": count(columns) + count(cores), "measured": count(columns[${taped}]) + count(cores[${taped}]), "last": log[-1].at }`,
    { ids: SEED_FLOORS.map((f) => floorId(f.key)) }
  );
  // The floor changed last (where the measuring is); none changed yet: the lowest with anything measured.
  const worked = rows.filter((r) => r.last).sort((a, b) => (b.last ?? "").localeCompare(a.last ?? ""))[0] ?? rows.filter((r) => r.measured > 0).sort((a, b) => a.order - b.order)[0];
  return worked ? { floor: worked.name, measured: worked.measured, total: worked.total, last: worked.last } : { floor: null, measured: 0, total: 0, last: null };
}

/**
 * Site updates at a glance: the last one posted. One small read of the website's own records, from Sanity's API CDN
 * (they change a few times a month; the Home page asks every 30 s while it's open, and CDN reads aren't the metered kind).
 */
async function updatesPart(): Promise<NonNullable<DashboardData["updates"]>> {
  const last = await client
    .withConfig({ useCdn: true })
    .fetch<{ date: string; title: string; photos: number | null } | null>(
      `*[_type == "progressReport"] | order(date desc, _createdAt desc)[0]{ date, title, "photos": count(photos) }`
    );
  return { last: last?.date ? { date: last.date, title: last.title ?? "", photos: last.photos ?? 0 } : null };
}

async function buyersPart(): Promise<NonNullable<DashboardData["buyers"]>> {
  const { buyers } = await listBuyers();
  const latest = buyers
    .flatMap((x) => (x.payments[0] ? [{ date: x.payments[0].date, name: x.name, receipt: x.payments[0].receipt }] : []))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))[0];
  return {
    count: buyers.length,
    paidUSD: Math.round(buyers.reduce((n, x) => n + x.paidUSD, 0)),
    priceUSD: Math.round(buyers.reduce((n, x) => n + x.priceUSD, 0)),
    last: latest ?? null,
  };
}

async function steelPart(me: TodoMe): Promise<NonNullable<DashboardData["steel"]>> {
  const { tracker: x } = await steelData(me);
  return { bought: x.tons, installed: x.installed, stock: x.stock, paid: x.paid, owed: x.owed, unknown: x.unknown };
}

async function cashflowPart(): Promise<NonNullable<DashboardData["cashflow"]>> {
  const { forecast: f } = await cashflowNow();
  return { now: f.now, lowest: f.lowest, short: f.short, weekly: f.wages.weekly };
}

async function ordersPart(): Promise<NonNullable<DashboardData["orders"]>> {
  const open = (await orderViews()).filter((o) => !o.done);
  const next = open.filter((o) => o.status === "planned").sort((a, b) => a.neededBy.localeCompare(b.neededBy))[0] ?? null;
  return {
    toOrder: open.filter((o) => o.status === "planned").length,
    ordered: open.filter((o) => o.status === "ordered").length,
    left: Math.round(open.reduce((n, o) => n + o.left, 0) * 100) / 100,
    late: open.filter((o) => o.late).length,
    next: next ? { number: next.number, neededBy: next.neededBy } : null,
  };
}

/** The home page's figures for this login: only the parts it opens. */
export async function getDashboard(me: TodoMe): Promise<DashboardData> {
  const today = ghanaDay();
  const has = (s: string) => me.sections.includes(s as never);
  const [todo, store, expenses, unread, rollcall, concrete, buyers, suppliers, steel, spending, cashflow, orders, asbuilt, updates, filings] = await Promise.all([
    has("todo") ? settle(todoPart(me, today)) : undefined,
    has("store") ? settle(storePart(me, today)) : undefined,
    has("expenses") ? settle(expensesPart(today)) : undefined,
    has("alerts") ? settle(unreadCount()) : undefined,
    has("rollcall") || has("payday") || has("workers") ? settle(rollcallParts(me, today)) : undefined,
    has("concrete") ? settle(concretePart(today)) : undefined,
    has("buyers") ? settle(buyersPart()) : undefined,
    has("suppliers") ? settle(suppliersOwed()) : undefined,
    has("steel") ? settle(steelPart(me)) : undefined,
    has("spending") ? settle(spendingPart(today)) : undefined,
    has("cashflow") ? settle(cashflowPart()) : undefined,
    has("orders") ? settle(ordersPart()) : undefined,
    has("asbuilt") ? settle(asbuiltPart()) : undefined,
    has("updates") ? settle(updatesPart()) : undefined,
    has("filings") ? settle(filingsTile()) : undefined,
  ]);
  return {
    today,
    ...(todo ? { todo } : {}),
    ...(store ? { store } : {}),
    ...(expenses ? { expenses } : {}),
    ...(unread !== undefined ? { alerts: { unread } } : {}),
    ...(rollcall ?? {}),
    ...(concrete ? { concrete } : {}),
    ...(buyers ? { buyers } : {}),
    ...(steel ? { steel } : {}),
    ...(asbuilt ? { asbuilt } : {}),
    ...(updates ? { updates } : {}),
    ...(suppliers ? { suppliers } : {}),
    ...(spending ? { spending } : {}),
    ...(cashflow ? { cashflow } : {}),
    ...(orders ? { orders } : {}),
    ...(filings ? { filings } : {}),
  };
}

/**
 * The Spending tile, light: QuickBooks' month totals (kept with each month read from the books) and the app's own
 * entries not sent to QuickBooks yet. (The page itself adds up every entry; just sent ones show there after the
 * next read.)
 */
async function spendingPart(today: string): Promise<NonNullable<DashboardData["spending"]>> {
  const month = today.slice(0, 7);
  const year = `${today.slice(0, 4)}-01`;
  const x = await getBuyersClient().fetch<{ qMonth: number | null; qYear: number | null; aMonth: number | null; aYear: number | null; bMonth: number | null; bYear: number | null; read: string | null }>(
    `{
      "qMonth": math::sum(*[_type == "qboTxnMonth" && string::startsWith(_id, $txnPrefix) && month == $month].costs),
      "qYear": math::sum(*[_type == "qboTxnMonth" && string::startsWith(_id, $txnPrefix) && month >= $year && month <= $month].costs),
      "aMonth": math::sum(*[_type == "siteExpense" && string::startsWith(_id, $expPrefix) && coalesce(kind, "expense") == "expense" && coalesce(forWho, "Site") in ["Site", "Event"] && !defined(billId) && !defined(qbo.txnId) && !defined(taxPaid) && date >= $monthStart].amount),
      "aYear": math::sum(*[_type == "siteExpense" && string::startsWith(_id, $expPrefix) && coalesce(kind, "expense") == "expense" && coalesce(forWho, "Site") in ["Site", "Event"] && !defined(billId) && !defined(qbo.txnId) && !defined(taxPaid) && date >= $yearStart].amount),
      "bMonth": math::sum(*[_type == "supplierBill" && string::startsWith(_id, $billPrefix) && !coalesce(deleted, false) && !defined(qbo.txnId) && date >= $monthStart].amount),
      "bYear": math::sum(*[_type == "supplierBill" && string::startsWith(_id, $billPrefix) && !coalesce(deleted, false) && !defined(qbo.txnId) && date >= $yearStart].amount),
      "read": *[_id == $historyId][0].fetchedAt
    }`,
    {
      txnPrefix: QBO_TXN_MONTH_PREFIX,
      expPrefix: EXPENSE_PREFIX,
      billPrefix: BILL_PREFIX,
      historyId: QBO_HISTORY_ID,
      month,
      year,
      monthStart: `${month}-01`,
      yearStart: `${year}-01`,
    }
  );
  const n = (v: number | null) => Number(v) || 0;
  return { month: n(x.qMonth) + n(x.aMonth) + n(x.bMonth), year: n(x.qYear) + n(x.aYear) + n(x.bYear), read: x.read };
}
