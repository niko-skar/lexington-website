/**
 * Market (18 Dec 2026, the office only): The Lexington next to the other new apartment buildings for sale in Accra
 * (Niko: "yes update the list and build the private page"). The other buildings' figures are checked by hand on each
 * developer's own website and kept in the private dataset, one record per building (lib/market/server.ts reads them);
 * none are written in this code. Ours come from the price list as the website shows it, so they're always today's.
 */

export const HOME_TYPES = ["studio", "1bed", "2bed", "3bed", "penthouse"] as const;
export type HomeType = (typeof HOME_TYPES)[number];
export const isHomeType = (value: unknown): value is HomeType => (HOME_TYPES as readonly unknown[]).includes(value);

export const TYPE_NAMES: Record<HomeType, string> = {
  studio: "Studio",
  "1bed": "1 bed",
  "2bed": "2 bed",
  "3bed": "3 bed",
  penthouse: "Penthouse",
};
/** "our cheapest studio", "our cheapest 1-bed". */
export const TYPE_WORDS: Record<HomeType, string> = {
  studio: "studio",
  "1bed": "1-bed",
  "2bed": "2-bed",
  "3bed": "3-bed",
  penthouse: "penthouse",
};

/** What a developer says about VAT on its prices. */
export type VatWords = "included" | "excluded" | "not stated";

/** A type of home in another building: its advertised starting price, and the size of that home when it's given. */
export interface TypePrice {
  type: HomeType;
  fromUSD: number;
  sizeM2: number | null;
  note: string | null;
}

/** Another building for sale, as its developer advertised it when last checked. */
export interface MarketBuilding {
  id: string;
  name: string;
  developer: string;
  area: string;
  /** "Off-plan", "Under construction". */
  status: string;
  completion: string | null;
  homes: number | null;
  floors: number | null;
  vat: VatWords;
  /** The payment plan in a line, when they give one. */
  plan: string | null;
  /** One starting price for the whole building, when they give no price per type. */
  fromUSD: number | null;
  types: TypePrice[];
  /** The starting price on the October 2026 list, to show what changed. */
  octFromUSD: number | null;
  /** Where the price was read: a link when there is one. */
  source: string | null;
  sourceName: string;
  /** The day the price was read, or the date on the developer's own list. */
  priceDate: string;
  notes: string | null;
}

/** A building that's selling but publishes no price. */
export interface UnpricedBuilding {
  name: string;
  developer: string;
  area: string;
  note: string;
}

/** Left out of the comparison, and why (sold out, finished, rentals, houses, outside Accra). */
export interface LeftOut {
  name: string;
  why: string;
}

/** Our cheapest home of a type still for sale, as the price list shows it. */
export interface OurType {
  type: HomeType;
  fromUSD: number;
  /** Its total area (balcony and terrace included), as the price list gives it. */
  sizeM2: number;
  unitNumber: string;
  /** How many of this type are still for sale. */
  forSale: number;
}

export interface OurBuilding {
  fromUSD: number | null;
  types: OurType[];
  forSale: number;
  /** VAT is in our prices (Site settings → VAT). */
  vatOn: boolean;
  vatRate: number;
  /** The offer running today (the same as the price calculator's), else null. */
  offer: { fullPct: number | null; planPct: number | null; until: string | null } | null;
}

export interface MarketData {
  /** When the other buildings were last checked (yyyy-mm-dd). */
  checkedOn: string | null;
  ours: OurBuilding;
  buildings: MarketBuilding[];
  unpriced: UnpricedBuilding[];
  leftOut: LeftOut[];
}

/** A building's lowest advertised price: its cheapest type, else its one building-wide price. */
export const buildingFrom = (b: Pick<MarketBuilding, "fromUSD" | "types">): number | null =>
  b.types.length ? Math.min(...b.types.map((t) => t.fromUSD)) : b.fromUSD;

/** The type a home on our price list counts as ("3BR Duplex Penthouse" is a penthouse). */
export function typeOfBedrooms(bedroomType: string | null | undefined): HomeType | null {
  const t = (bedroomType ?? "").toLowerCase();
  if (t.includes("penthouse")) return "penthouse";
  if (t.startsWith("studio")) return "studio";
  if (t.startsWith("one")) return "1bed";
  if (t.startsWith("two")) return "2bed";
  if (t.startsWith("three")) return "3bed";
  return null;
}

/** A price less a percentage, to the whole dollar (as the price calculator works it out). */
export const lessPct = (price: number, pct: number) => Math.round((price * (100 - pct)) / 100);

/** A price per square metre, to the dollar, when the size is known. */
export const perM2 = (price: number, size: number | null | undefined): number | null => (size && size > 0 ? Math.round(price / size) : null);
