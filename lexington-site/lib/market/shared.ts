/**
 * Market (18 Dec 2026, the office only): The Lexington next to the other new apartment buildings for sale in Accra
 * (Niko: "yes update the list and build the private page"), compared above all on the price per square metre ("for me
 * thats the more important comparison is the price per sqm"). The other buildings' figures are checked by hand on each
 * developer's own website, brochures and price lists, and kept in the private dataset, one record per building
 * (lib/market/server.ts reads them); none are written in this code. Ours come from the price list as the website shows
 * it, so they're always today's.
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
/** "Studios", "1-beds": a type in the plural, at the start of a line. */
export const TYPE_PLURALS: Record<HomeType, string> = {
  studio: "Studios",
  "1bed": "1-beds",
  "2bed": "2-beds",
  "3bed": "3-beds",
  penthouse: "Penthouses",
};

/** What a developer says about VAT on its prices. */
export type VatWords = "included" | "excluded" | "not stated";

/**
 * How a developer's sizes are measured. Ours are inside the walls, balcony included ("inside"). Where a developer gives
 * an inside ("net") size and a bigger "gross" one, the inside one is used, so the price per m² is like for like, and the
 * gross one is kept to show; "gross" alone (walls, and sometimes a share of the corridors, included) makes a price per m²
 * look lower than it is.
 */
export type SizeBasis = "inside" | "gross" | "not stated";

/** A type of home in another building: its advertised starting price, and the size of that home when it's given. */
export interface TypePrice {
  type: HomeType;
  fromUSD: number;
  sizeM2: number | null;
  /** Their "gross" size of the same home, when they give one as well. */
  grossM2: number | null;
  note: string | null;
}

/**
 * One home (or one kind of home) with its price and size, from a developer's list: shown when the building is opened.
 * A type the building's record leaves out is taken from its cheapest home here (lib/market/server.ts).
 */
export interface PricedHome {
  type: HomeType;
  label: string;
  priceUSD: number;
  sizeM2: number;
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
  /** The developer's own headline "from" price for the whole building, when it gives one. */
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
  sizeBasis: SizeBasis;
  /** Where the sizes come from, in a line, when not from the same page as the price. */
  sizesFrom: string | null;
  /** The sizes come from an agent's or a listing site's page, not the developer's own. */
  sizesByAgent: boolean;
  /** Their homes with a price and a size, when a list gives them. */
  priced: PricedHome[];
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
  /** The price per m² of every home still for sale, averaged (each at its lowest price on the list). */
  allHomesPerM2: number | null;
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

/** A building's starting price: the developer's own headline figure, else its cheapest type. */
export const buildingFrom = (b: Pick<MarketBuilding, "fromUSD" | "types">): number | null =>
  b.fromUSD ?? (b.types.length ? Math.min(...b.types.map((t) => t.fromUSD)) : null);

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

const mean = (values: number[]): number | null => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null);

/** The price per m² of each type with a size: the starting price over the size of that home. */
export function perM2ByType(types: readonly { type: HomeType; fromUSD: number; sizeM2: number | null }[]): Partial<Record<HomeType, number>> {
  const out: Partial<Record<HomeType, number>> = {};
  for (const t of types) {
    const each = perM2(t.fromUSD, t.sizeM2);
    if (each !== null) out[t.type] = each;
  }
  return out;
}

/** Ours or a building's average price per m²: of its types with a size, each at its starting price. */
export const averagePerM2 = (byType: Partial<Record<HomeType, number>>): number | null => mean(Object.values(byType));

/**
 * Another building against ours, like for like: its average price per m² and ours over the types we both have with a
 * size, and how much more (or, below 0, less) theirs is, in whole percent. Null when we share no type.
 */
export function againstOurs(theirs: Partial<Record<HomeType, number>>, ours: Partial<Record<HomeType, number>>) {
  const shared = HOME_TYPES.filter((t) => theirs[t] !== undefined && ours[t] !== undefined);
  if (!shared.length) return null;
  const them = mean(shared.map((t) => theirs[t] as number)) as number;
  const us = mean(shared.map((t) => ours[t] as number)) as number;
  return { types: shared, theirs: them, ours: us, pct: Math.round(((them - us) / us) * 100) };
}
