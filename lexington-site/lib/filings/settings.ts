import "server-only";

import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { FILINGS_ID } from "@/lib/site/ids";
import { DAY_RE, EMPTY_SETTINGS, MONTH_RE, SETUP, STAFF_CATEGORIES, WHT_KINDS, type FilingSettings, type StaffCategory, type SupplierSet, type WhtType } from "./shared";

// Tax & filings' settings, read (lib/filings/server.ts saves them). Apart from the rest so Buyers and the receipts can read
// the switch-over, the VAT date and the company without a loop back through the filings (which read the buyers).

type Data = Record<string, unknown>;
export const WHT_TYPES: readonly WhtType[] = WHT_KINDS;
export const obj = (v: unknown): Data => (v && typeof v === "object" && !Array.isArray(v) ? (v as Data) : {});

/** The settings as stored, every field there and sound. */
export function settingsFrom(raw: unknown): FilingSettings {
  const r = obj(raw);
  const day = (v: unknown) => (typeof v === "string" && DAY_RE.test(v) ? v : null);
  const staff = Array.isArray(r.staff)
    ? (r.staff as Data[])
        .filter((x) => x && typeof x.id === "string" && typeof x.name === "string" && Number(x.salary) > 0 && typeof x.from === "string" && MONTH_RE.test(x.from))
        .map((x) => ({
          id: String(x.id),
          name: String(x.name),
          category: (STAFF_CATEGORIES as readonly string[]).includes(String(x.category)) ? (x.category as StaffCategory) : "Juniors",
          card: typeof x.card === "string" && x.card ? x.card : null,
          salary: Number(x.salary),
          ssnit: x.ssnit === true,
          from: String(x.from),
          until: typeof x.until === "string" && MONTH_RE.test(x.until) ? x.until : null,
        }))
    : [];
  const c = obj(r.company);
  return {
    company: typeof c.name === "string" && c.name ? { name: String(c.name), regNo: String(c.regNo ?? ""), tin: String(c.tin ?? ""), incorporated: day(c.incorporated) ?? "2026-11-17", address: String(c.address ?? ""), auditor: String(c.auditor ?? ""), taxOffice: String(c.taxOffice ?? "") } : null,
    vatFrom: day(r.vatFrom),
    payFrom: typeof r.payFrom === "string" && MONTH_RE.test(r.payFrom) ? r.payFrom : null,
    workersSsnitFrom: typeof r.workersSsnitFrom === "string" && MONTH_RE.test(r.workersSsnitFrom) ? r.workersSsnitFrom : null,
    dpcFrom: day(r.dpcFrom),
    staff,
    suppliers: Object.fromEntries(
      Object.entries(obj(r.suppliers)).map(([k, v]) => {
        const x = obj(v);
        const set: SupplierSet = {
          ...(WHT_TYPES.includes(x.type as WhtType) ? { type: x.type as WhtType } : {}),
          ...(typeof x.tin === "string" && x.tin ? { tin: x.tin } : {}),
          ...(typeof x.gra === "string" && x.gra ? { gra: x.gra } : {}),
          ...(typeof x.place === "string" && x.place ? { place: x.place } : {}),
          ...(typeof x.contract === "number" && x.contract > 0 ? { contract: x.contract } : {}),
        };
        return [k, set];
      })
    ),
    vatBuyers: Object.fromEntries(Object.entries(obj(r.vatBuyers)).filter(([, v]) => typeof v === "boolean")) as Record<string, boolean>,
    rates: Object.fromEntries(Object.entries(obj(r.rates)).filter(([, v]) => typeof v === "number" && v > 0)) as Record<string, number>,
    // A worker's Ghana Card number, or that they have none (a number typed wins).
    workers: Object.fromEntries(
      Object.entries(obj(r.workers))
        .map(([k, v]) => [k, obj(v)] as const)
        .filter(([, v]) => (typeof v.card === "string" && v.card) || v.noCard === true)
        .map(([k, v]) => [k, typeof v.card === "string" && v.card ? { card: String(v.card) } : { noCard: true }])
    ),
    setup: Object.fromEntries(
      Object.entries(obj(r.setup))
        .map(([k, v]) => [k, obj(v)] as const)
        .filter(([k, v]) => SETUP.some((s) => s.id === k) && typeof v.at === "string")
        .map(([k, v]) => [k, { at: String(v.at), by: String(v.by ?? ""), note: typeof v.note === "string" && v.note ? v.note : null }])
    ),
  };
}

export async function readSettings(): Promise<{ settings: FilingSettings; rev: string | null }> {
  const doc = await getBuyersClient().fetch<{ json?: string; _rev?: string } | null>(`*[_id == $id][0]{ json, _rev }`, { id: FILINGS_ID });
  let raw: unknown = null;
  try {
    raw = doc?.json ? JSON.parse(doc.json) : null;
  } catch {
    raw = null;
  }
  return { settings: raw ? settingsFrom(raw) : { ...EMPTY_SETTINGS }, rev: doc?._rev ?? null };
}

/** The settings from their stored JSON (empty when there is none, or it doesn't read). */
export function settingsFromJson(json: string | null | undefined): FilingSettings {
  try {
    return json ? settingsFrom(JSON.parse(json)) : { ...EMPTY_SETTINGS };
  } catch {
    return { ...EMPTY_SETTINGS };
  }
}
