import type { PaydayLine } from "@/lib/expenses/shared";

// What a pay week's payments in Payday make in the expenses (lib/rollcall/wages.ts): one wage entry per way of
// paying (MoMo, cash, bank), one line per worker paid, the steel machines on their own, and the MoMo charges sent
// with the Affinity file on theirs. Kept apart from the server code so it can be checked on its own.

/** The first pay week paid in the app (the roll call moved in on Sunday 1 Nov 2026): earlier weeks' wages were typed by hand. */
export const WAGES_FROM_WEEK = "2026-11-02";

/** The roll call's trades and their groups (its TRADES table): the group decides the QuickBooks class. */
export const TRADE_GROUP: Record<string, string> = {
  mforeman: "masonry",
  mason: "masonry",
  labourer: "masonry",
  carpenter: "carpentry",
  foreman: "carpentry",
  steel: "steel",
};
/**
 * A worker's trade in a pay week: someone moved to another trade keeps the old one in the weeks before the move
 * (2 Dec 2026, a labourer to the steel benders "from last week on only"), so a payment for one of those weeks stays on
 * the old trade's QuickBooks class. `history` is the roll call's [{ until, trade }], until = the old trade's last
 * day; the roll call page's asOf() is the same rule.
 */
export function tradeInWeek(w: { trade?: string; history?: unknown } | undefined, week: string): string | undefined {
  let found: { until: string; trade: string } | null = null;
  for (const x of Array.isArray(w?.history) ? (w.history as unknown[]) : []) {
    const h = x as { until?: unknown; trade?: unknown } | null;
    if (h && typeof h.until === "string" && typeof h.trade === "string" && TRADE_GROUP[h.trade] && week <= h.until && (!found || h.until < found.until)) {
      found = { until: h.until, trade: h.trade };
    }
  }
  return found ? found.trade : w?.trade;
}

/** Payday's ways of paying, as the expenses name them. */
export const PAY_METHOD: Record<string, "MoMo" | "Cash" | "Bank transfer"> = { momo: "MoMo", cash: "Cash", bank: "Bank transfer" };

export interface PaydayGroup {
  /** The end of the entry's id: "momo", "cash", "bank", "mach" for the machines, or "chg" for the MoMo charges. */
  key: string;
  method: "MoMo" | "Cash" | "Bank transfer";
  kind: "workers" | "machines" | "charges";
  lines: PaydayLine[];
}

type Paid = { amount?: unknown; at?: unknown; method?: unknown; ref?: unknown; to?: unknown; tax?: unknown; ssnit?: unknown; employee?: unknown; charge?: unknown };
const money = (n: unknown) => (typeof n === "number" ? n : Number(n));
/** Tax kept back on a payment (from the switch-over), or a payment's MoMo charge: a sound amount, else 0. */
const kept = (n: unknown) => {
  const v = Math.round(money(n) * 100) / 100;
  return Number.isFinite(v) && v > 0 ? v : 0;
};

/**
 * The entries a week's payments make. `paid` is the week's record as the roll call keeps it (worker id ->
 * { amount, at, method, ref, tax?, ssnit?, employee? }, and "machines" -> { amount, at, method, to }); `workers` gives names and
 * trades; `week` (its Monday) picks the trade each worker had that week. From the switch-over the page keeps tax back:
 * amount is what the worker got, tax and ssnit what was kept back, so the line's amount (their pay) is all three.
 * A payment sent with the Affinity file carries its MoMo charge (sent on top of the pay, 12 Dec 2026) on its first
 * worker's record: the charges are their own entry (14 Dec 2026: "add the momo charges to the books too"), a line
 * per payment on the class of that worker's trade, so they cost the wages' trades without counting as anyone's pay.
 */
export function paydayGroups(
  paid: Record<string, unknown>,
  workers: ReadonlyMap<string, { name?: string; trade?: string; history?: unknown }>,
  week?: string
): PaydayGroup[] {
  const byMethod = new Map<string, PaydayLine[]>();
  const charges: PaydayLine[] = [];
  const groups: PaydayGroup[] = [];
  for (const [id, raw] of Object.entries(paid)) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Paid;
    const amount = Math.round(money(p.amount) * 100) / 100;
    const method = typeof p.method === "string" && PAY_METHOD[p.method] ? p.method : "cash";
    if (!(amount > 0) || typeof p.at !== "string" || Number.isNaN(Date.parse(p.at))) continue;
    const ref = typeof p.ref === "string" && p.ref.trim() ? p.ref.trim().slice(0, 40) : null;
    if (id === "machines") {
      const to = typeof p.to === "string" && p.to.trim() ? p.to.trim().slice(0, 80) : "Steel machines";
      groups.push({ key: "mach", method: PAY_METHOD[method], kind: "machines", lines: [{ id, name: to, group: "machines", amount, at: p.at, ref }] });
      continue;
    }
    const w = workers.get(id);
    const tax = kept(p.tax);
    const ssnit = kept(p.ssnit);
    const line: PaydayLine = {
      id,
      name: (w?.name ?? "").trim() || "A worker",
      group: TRADE_GROUP[(week ? tradeInWeek(w, week) : w?.trade) ?? ""] ?? "masonry",
      amount: Math.round((amount + tax + ssnit) * 100) / 100,
      ...(tax || ssnit ? { tax, ssnit } : {}),
      // Paid as an employee (PAYE and SSNIT): the PAYE return lists them apart from the casual workers.
      ...(p.employee === true ? { employee: true } : {}),
      at: p.at,
      ref,
    };
    byMethod.set(method, [...(byMethod.get(method) ?? []), line]);
    const charge = kept(p.charge);
    if (charge && method === "momo") charges.push({ id, name: line.name, group: line.group, amount: charge, at: p.at, ref });
  }
  for (const method of ["momo", "cash", "bank"]) {
    const lines = byMethod.get(method);
    if (lines?.length) groups.push({ key: method, method: PAY_METHOD[method], kind: "workers", lines: lines.sort((a, b) => a.name.localeCompare(b.name)) });
  }
  if (charges.length) groups.push({ key: "chg", method: PAY_METHOD.momo, kind: "charges", lines: charges.sort((a, b) => a.name.localeCompare(b.name)) });
  return groups;
}

/** The pay weeks the evening check brings up to date (lib/rollcall/wages.ts catchUpWages): last week's Monday and this week's. Accra is on UTC. */
export function catchUpWeeks(now: Date): string[] {
  const monday = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`) - ((now.getUTCDay() + 6) % 7) * 86_400_000;
  return [monday - 7 * 86_400_000, monday].map((t) => new Date(t).toISOString().slice(0, 10));
}

/** The entry's figures: the total pay, the tax kept back from it (or null), and the day of the latest payment in it (when the money last left). */
export function groupFigures(g: PaydayGroup): { amount: number; taxKept: number | null; date: string } {
  const amount = Math.round(g.lines.reduce((n, l) => n + l.amount, 0) * 100) / 100;
  const taxKept = Math.round(g.lines.reduce((n, l) => n + (l.tax ?? 0) + (l.ssnit ?? 0), 0) * 100) / 100;
  const date = g.lines.map((l) => l.at).sort().pop()!.slice(0, 10);
  return { amount, taxKept: taxKept || null, date };
}
