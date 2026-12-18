import "server-only";

import { calcHomesFrom, calcOfferFrom } from "@/lib/calculatorHomes";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { client } from "@/lib/sanity/client";
import { packageTiersQuery, siteSettingsQuery, unitsQuery } from "@/lib/sanity/queries";
import type { PackageTiers, SiteSettings, Unit } from "@/lib/sanity/types";
import { vatFrom } from "@/lib/vat";

import {
  HOME_TYPES,
  isHomeType,
  typeOfBedrooms,
  type LeftOut,
  type MarketBuilding,
  type MarketData,
  type OurBuilding,
  type OurType,
  type PricedHome,
  type SizeBasis,
  type TypePrice,
  type UnpricedBuilding,
  type VatWords,
} from "./shared";

// The other buildings live in the PRIVATE dataset: one "marketBuilding" record each (marketbuilding-<slug>), and one
// "marketList" (marketlist) with the day they were checked, the buildings with no published price and the ones left out.
// They are written from a laptop when the prices are checked again, one copy for the live site and for testing alike:
// this side only reads them.
const MARKET_QUERY = `{
  "buildings": *[_type == "marketBuilding" && !(_id in path("drafts.**"))] | order(name asc),
  "list": *[_id == "marketlist"][0]
}`;

/* eslint-disable @typescript-eslint/no-explicit-any -- records written by hand: each field is checked as it's read */
const text = (v: any): string => (typeof v === "string" ? v.trim() : "");
const textOrNull = (v: any): string | null => text(v) || null;
const num = (v: any): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const vatWords = (v: any): VatWords => (v === "included" || v === "excluded" ? v : "not stated");
const sizeBasis = (v: any): SizeBasis => (v === "inside" || v === "gross" ? v : "not stated");

function typePrice(v: any): TypePrice | null {
  const fromUSD = num(v?.fromUSD);
  if (!isHomeType(v?.type) || fromUSD === null) return null;
  return { type: v.type, fromUSD, sizeM2: num(v?.sizeM2), grossM2: num(v?.grossM2), note: textOrNull(v?.note) };
}

function pricedHome(v: any): PricedHome | null {
  const priceUSD = num(v?.priceUSD);
  const sizeM2 = num(v?.sizeM2);
  if (!isHomeType(v?.type) || priceUSD === null || sizeM2 === null) return null;
  return { type: v.type, label: text(v?.label) || v.type, priceUSD, sizeM2, note: textOrNull(v?.note) };
}

/** A building's types, and any type its record leaves out taken from the cheapest home of that type on its list. */
function withListedTypes(types: TypePrice[], priced: PricedHome[]): TypePrice[] {
  const out = [...types];
  for (const h of [...priced].sort((a, b) => a.priceUSD - b.priceUSD)) {
    if (!out.some((t) => t.type === h.type)) out.push({ type: h.type, fromUSD: h.priceUSD, sizeM2: h.sizeM2, grossM2: null, note: h.note });
  }
  return out.sort((a, b) => HOME_TYPES.indexOf(a.type) - HOME_TYPES.indexOf(b.type));
}

function building(v: any): MarketBuilding | null {
  const name = text(v?.name);
  if (!name) return null;
  const priced = (Array.isArray(v?.priced) ? v.priced : []).map(pricedHome).filter((h: PricedHome | null): h is PricedHome => h !== null);
  const types = withListedTypes((Array.isArray(v?.types) ? v.types : []).map(typePrice).filter((t: TypePrice | null): t is TypePrice => t !== null), priced);
  const fromUSD = num(v?.fromUSD);
  if (!types.length && fromUSD === null) return null;
  return {
    id: text(v?.slug) || String(v?._id ?? name).replace(/^marketbuilding-/, ""),
    name,
    developer: text(v?.developer),
    area: text(v?.area),
    status: text(v?.status),
    completion: textOrNull(v?.completion),
    homes: num(v?.homes),
    floors: num(v?.floors),
    vat: vatWords(v?.vat),
    plan: textOrNull(v?.plan),
    fromUSD,
    types,
    octFromUSD: num(v?.octFromUSD),
    source: /^https:\/\//.test(text(v?.source)) ? text(v.source) : null,
    sourceName: text(v?.sourceName),
    priceDate: text(v?.priceDate),
    notes: textOrNull(v?.notes),
    sizeBasis: sizeBasis(v?.sizeBasis),
    sizesFrom: textOrNull(v?.sizesFrom),
    sizesByAgent: v?.sizesByAgent === true,
    priced,
  };
}

const unpriced = (v: any): UnpricedBuilding | null =>
  text(v?.name) ? { name: text(v.name), developer: text(v?.developer), area: text(v?.area), note: text(v?.note) } : null;
const leftOut = (v: any): LeftOut | null => (text(v?.name) ? { name: text(v.name), why: text(v?.why) } : null);
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Today's offer (the same as the price calculator's), or null when none is running. */
function offerNow(settings: SiteSettings, today: string): OurBuilding["offer"] {
  const offer = calcOfferFrom(settings.promoBanner, today);
  if (!offer || (!offer.fullPct && !offer.planPct)) return null;
  return { fullPct: offer.fullPct || null, planPct: offer.planPct || null, until: offer.until };
}

/** Ours: the cheapest home of each type still for sale, priced as the website shows it (VAT in while it's on). */
function oursFrom(units: readonly Unit[], tiers: PackageTiers | null, settings: SiteSettings, today: string): OurBuilding {
  const vat = vatFrom(settings);
  const homes = calcHomesFrom(units, tiers?.tiers ?? [], vat);
  const byType = new Map<string, OurType>();
  let fromUSD: number | null = null;
  const eachM2: number[] = [];
  for (const home of homes) {
    const type = typeOfBedrooms(home.type);
    const prices = Object.values(home.prices).filter((p) => p > 0);
    if (!type || !prices.length) continue;
    const price = Math.min(...prices);
    fromUSD = fromUSD === null ? price : Math.min(fromUSD, price);
    if (home.areaSqm > 0) eachM2.push(price / home.areaSqm);
    const had = byType.get(type);
    if (!had) byType.set(type, { type, fromUSD: price, sizeM2: home.areaSqm, unitNumber: home.unitNumber, forSale: 1 });
    else {
      had.forSale += 1;
      if (price < had.fromUSD) Object.assign(had, { fromUSD: price, sizeM2: home.areaSqm, unitNumber: home.unitNumber });
    }
  }
  return {
    fromUSD,
    types: HOME_TYPES.map((t) => byType.get(t)).filter((t): t is OurType => !!t),
    forSale: homes.length,
    allHomesPerM2: eachM2.length ? Math.round(eachM2.reduce((a, b) => a + b, 0) / eachM2.length) : null,
    vatOn: vat.on,
    vatRate: vat.rate,
    offer: offerNow(settings, today),
  };
}

/** Everything the Market page shows. */
export async function marketData(): Promise<MarketData> {
  const today = new Date().toISOString().slice(0, 10);
  const [units, tiers, settings, market] = await Promise.all([
    client.fetch<Unit[]>(unitsQuery),
    client.fetch<PackageTiers | null>(packageTiersQuery),
    client.fetch<SiteSettings>(siteSettingsQuery),
    getBuyersClient().fetch<{ buildings?: unknown[]; list?: { checkedOn?: unknown; unpriced?: unknown[]; leftOut?: unknown[] } | null }>(MARKET_QUERY),
  ]);
  return {
    checkedOn: textOrNullDate(market?.list?.checkedOn),
    ours: oursFrom(units ?? [], tiers, settings, today),
    buildings: (market?.buildings ?? []).map(building).filter((b): b is MarketBuilding => b !== null),
    unpriced: (market?.list?.unpriced ?? []).map(unpriced).filter((u): u is UnpricedBuilding => u !== null),
    leftOut: (market?.list?.leftOut ?? []).map(leftOut).filter((l): l is LeftOut => l !== null),
  };
}

function textOrNullDate(v: unknown): string | null {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
