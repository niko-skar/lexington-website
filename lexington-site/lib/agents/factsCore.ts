/**
 * What the agents may say about The Lexington: the live website data, gathered in
 * one "fact pack", plus the sums made from it (offer prices, square feet).
 *
 * WHY. Every claim in a reply or a post must come from the website's own data
 * (Niko's rule after the "rooftop pool" mistake). So the agents never look facts
 * up for themselves: this pack is the whole of what they are told, and the fact
 * check (factcheck.ts) holds every number they write against the same pack.
 *
 * Everything a buyer can read on the website is in here (Niko, 22 Dec 2026: "any information that is on the website it
 * can serve to customers, you know the building management costs, so why does it keep handing it over to me?"): the
 * homes and the offer, the building fee (the Invest page's guide and each home's estimate, as the price calculator
 * shows it), reserving and paying, the finishes and what each includes, parking and storage, the amenities and the
 * building's features, the location and the drive times, the developer's story, and the pages that say more.
 * The rental guide figures and the projected yield are only given when asked for (factPackText's rentals option, and
 * the fact check allows them only when the person asked about renting): ads and posts never get them.
 *
 * Left out on purpose: the Invest page's old upfront-discount table and 12-month schedule (they conflicted with the
 * current offer), the developer company's name (CLAIMS in factcheck.ts), and anything not on the website.
 *
 * Pure: lib/agents/facts.ts loads the data from Sanity; this file only reads it.
 */
import { SQFT_PER_SQM } from "@/lib/area";
import { FEE_PER_SQM, monthlyFee } from "@/lib/calculator";
import { extrasFor } from "@/lib/extras";
import { formatUSD } from "@/lib/format";
import { googleMapsUrl } from "@/lib/maps";
import { has3DModel } from "@/lib/models3d";
import { NEARBY_PLACES } from "@/lib/places";
import { RESERVATION_FEE_USD, unitTypeFor } from "@/lib/reservation/config";
import { ESTIMATED_COMPLETION, POSTAL_ADDRESS, SITE_URL } from "@/lib/seo";
import { freeTimesText, type SlotKey } from "@/lib/siteVisits/shared";
import { NO_VAT, feeVatSuffix, withVat, type Vat } from "@/lib/vat";

export interface RawFacts {
  units: Array<{
    unitNumber: string;
    bedroomType: string;
    floor: number;
    areaSqm: number;
    balconySqm?: number | null;
    terraceSqm?: number | null;
    priceUSD: number;
    status: string;
    minPackageTier?: string | null;
  }>;
  promoBanner?: OfferSettings | null;
  contact: { phone: string; email: string; office: string };
  /** The finish packages, with what each includes (the Residences page's cards). */
  tiers: Array<{ key: string; name: string; ratePerSqm: number; badge?: string | null; description?: string | null; features?: string[] | null; note?: string | null }>;
  mortgage: { note?: string; rows?: Array<{ milestone: string; timeframe: string; option1: string }> } | null;
  /** The Invest page's "Ongoing costs": guide is its small "As a guide: about US$1–2 per m² a month." line. */
  serviceCharge: { description?: string; coveredItems?: string[]; note?: string; guide?: string | null } | null;
  /** caption: the line the Amenities page shows for it ("An 8.6-metre pool, half indoors and half outdoors, …"). */
  amenities: Array<{ name: string; category: string; caption?: string | null }>;
  /** The Invest page's "Buy to Rent" guide figures: rent a month by kind of home ("$900–$1,300/mo"), the projected yield. */
  rentals?: { studioRange?: string | null; oneBedroomRange?: string | null; twoBedroomRange?: string | null; projectedYieldPct?: number | null } | null;
  /** The newest site update posted with the progress reporter, if any. */
  latestUpdate?: { date: string; title?: string; text?: string } | null;
  /** VAT on the prices (Site settings; off until registered). */
  vat?: Vat;
}

export interface OfferFact {
  /** The banner's words, as the website shows them (without the "⚡UPDATE⚡" flourish). */
  text: string;
  fullPaymentPct: number | null;
  planPct: number | null;
  planMonths: number | null;
  /** The last day of the offer (YYYY-MM-DD), when the banner names one. */
  endsOn: string | null;
  /** The banner still shows it, but its last day has passed. */
  ended: boolean;
}

/** Site settings → "Current offer": the offer's words, and the words of the one that follows it. */
export interface OfferSettings {
  enabled?: boolean | null;
  message?: string | null;
  /** The offer that takes over by itself the day after the current one's last day (Niko, 17 Nov 2026: Phase 1's
   *  15% / 8% ends 30 November, then "10% full payment, 5% payment plan from 1 Dec"). */
  next?: string | null;
}

/** The next offer, while the current one still runs: its words and its first day. */
export type NextOfferFact = OfferFact & { startsOn: string };

export interface UnitFact {
  unitNumber: string;
  /** As the unit list stores it, e.g. "One Bedroom". */
  type: string;
  /** In words, e.g. "One-bedroom apartment". */
  typeLine: string;
  floor: number;
  floorName: string;
  areaSqm: number;
  areaSqft: number;
  /** How much of the size is balcony (0 when the home has none or it is not known); the rest is the internal area. */
  balconySqm: number;
  balconySqft: number;
  /** How much of the size is roof terrace (0 when the home has none). */
  terraceSqm: number;
  terraceSqft: number;
  /** The list price as the website shows it: with the VAT in it while VAT is on. */
  priceUSD: number;
  status: "available" | "reserved" | "sold";
  /** The price with the offer's full-payment discount, while an offer runs (available units only). */
  fullPaymentPriceUSD: number | null;
  /** The price with the offer's payment-plan discount, while an offer runs (available units only). */
  planPriceUSD: number | null;
  /** The unit's pop-up on the Residences page: plan, size, price (and the 3D plan where there is one). */
  link: string;
  reserveLink: string;
  has3D: boolean;
  /** The lowest finish the unit is sold with ("Standard", or "Premium" for the penthouses). */
  baseFinish: string;
  /** Its building management fee, estimated, in dollars a month: low and high, as the price calculator shows it. */
  feeLowUSD?: number;
  feeHighUSD?: number;
}

/** A finish package as the Residences page shows it: its line, what it includes and its small print. */
export interface FinishFact {
  name: string;
  ratePerSqm: number;
  badge: string | null;
  description?: string;
  includes?: string[];
  note?: string;
}

/** The Invest page's rental guide: rent a month for each kind of home ("$900–$1,300 a month"), and the projected yield. */
export interface RentalsFact {
  ranges: Array<{ kind: string; text: string; low: number; high: number }>;
  yieldPct: number | null;
}

export interface FactPack {
  /** YYYY-MM-DD (UTC: Ghana's own date). */
  today: string;
  units: UnitFact[];
  /** The offer the website banner shows now, or null when none runs. */
  offer: OfferFact | null;
  /** While the offer runs: the one that takes over the day after its last day (smaller discounts), if one is set. */
  nextOffer?: NextOfferFact | null;
  /** VAT on the prices: while on, every price here already has the VAT in it, as the website shows it. */
  vat: Vat;
  reservationFeeUSD: number;
  finishes: FinishFact[];
  extras: string[];
  mortgage: { note: string; steps: string[] } | null;
  /** guide: the Invest page's guide figure line ("As a guide: about US$1–2 per m² a month."), "" when it has none. */
  serviceCharge: { description: string; covers: string[]; note: string; guide?: string } | null;
  /** about: the line the Amenities page shows for an amenity, where it has one. */
  amenities: { rooftop: string[]; signature: string[]; building: string[]; about?: Array<{ name: string; text: string }> };
  /** The rental guide (only given to whoever asks about renting out: factPackText's rentals option). */
  rentals?: RentalsFact | null;
  /** The drive from the building to the places nearby, as the home page gives them. */
  nearby?: ReadonlyArray<{ place: string; time: string }>;
  completion: string;
  latestUpdate: { date: string; title: string; text: string } | null;
  contact: { phone: string; email: string; office: string };
  address: string;
  /** map: the building's Google Maps pin (lib/maps), or "" where it must not be used (ads). */
  links: {
    residences: string;
    reserve: string;
    gallery: string;
    amenities: string;
    progress: string;
    contact: string;
    visit: string;
    map: string;
    /** How to Buy (/invest): prices, payment plans, the mortgage, the building fee. */
    invest?: string;
    /** The price calculator: any home's payments and building fee. */
    calculator?: string;
    /** Buying from abroad, step by step. */
    abroad?: string;
    /** The developer's story. */
    about?: string;
    /** Today's price list as a PDF, by email or WhatsApp (the form on the How to Buy page). */
    priceList?: string;
  };
  /** The Residences page showing one kind of home only, cheapest first (/residences?type=2-bed): the kinds still available. */
  typeLinks?: Array<{ label: string; url: string }>;
  /** The site-visit hours free to book now (only the chat assistant is given them: it can book one). */
  visits?: { free: SlotKey[]; nowMs: number };
}

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The offer in the website banner, read from its words, e.g. "Phase 1 pricing ends
 * 31st of October — 15% off with full payment or 8% off with flexible payment plans
 * up to 12 months." A number the words don't clearly give stays null (and is then
 * never quoted as a sum). Null when the banner is off or empty.
 */
export function parseOffer(message: string | undefined | null, enabled: boolean | undefined | null, today: string): OfferFact | null {
  if (!enabled || !message?.trim()) return null;
  const text = message
    .replace(/⚡\s*update\s*⚡/gi, "")
    .replace(/⚡/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const full = /(\d{1,2}(?:\.\d+)?)\s*%\s*off\s+(?:with|for|on|when\s+paying)\s+(?:a\s+)?(?:full\s+payment|paying\s+in\s+full|payment\s+in\s+full)/i.exec(text);
  const plan = /(\d{1,2}(?:\.\d+)?)\s*%\s*off\s+(?:with|for|on)\s+[^.%]*?payment\s+plans?(?:[^.%]*?up\s+to\s+(\d{1,2})\s+months?)?/i.exec(text);
  const end = /ends?\s+(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]+)(?:,?\s+(\d{4}))?/i.exec(text);

  let endsOn: string | null = null;
  if (end) {
    const month = MONTHS.findIndex((m) => m.startsWith(end[2].toLowerCase().slice(0, 3)));
    const day = Number(end[1]);
    if (month >= 0 && day >= 1 && day <= 31) {
      // Without a year, the one that puts the day nearest today, as adsHealthCore's pastDeadlines reads it:
      // "ends 30th of November" read in January is the November just gone, not next November (otherwise an
      // offer left in Site settings would come back to life on 1 January).
      const thisYear = Number(today.slice(0, 4));
      const years = end[3] ? [Number(end[3])] : [thisYear - 1, thisYear, thisYear + 1];
      const away = (iso: string) => Math.abs(Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`));
      endsOn =
        years
          .map((year) => `${year}-${pad(month + 1)}-${pad(day)}`)
          // A real calendar day only ("31 September" is not one).
          .filter((iso) => new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso)
          .sort((a, b) => away(a) - away(b))[0] ?? null;
    }
  }

  return {
    text,
    fullPaymentPct: full ? Number(full[1]) : null,
    planPct: plan ? Number(plan[1]) : null,
    planMonths: plan?.[2] ? Number(plan[2]) : null,
    endsOn,
    ended: endsOn !== null && endsOn < today,
  };
}

/** The day after an ISO day (YYYY-MM-DD). */
export function dayAfter(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * The offer that applies today, and the one that follows it. The current offer runs to its last day;
 * from the day after, the next one (Site settings → "Offer after the last day") takes over by itself,
 * on the website, in the replies, the chat and the adverts, so nobody has to change anything at
 * midnight. Switching the offer off stops both. Without a next offer, nothing changes: the current
 * one is simply over after its last day.
 */
export function offerSchedule(
  settings: OfferSettings | null | undefined,
  today: string
): { now: OfferFact | null; next: NextOfferFact | null } {
  const current = parseOffer(settings?.message, settings?.enabled, today);
  const nextWords = settings?.next?.trim();
  // A next offer starts the day after the current one's last day, so it needs that day.
  if (!current?.endsOn || !nextWords) return { now: current, next: null };
  const startsOn = dayAfter(current.endsOn);
  let following = parseOffer(nextWords, settings?.enabled, today);
  if (!following) return { now: current, next: null };
  // Its own last day, written without a year, is the first such day after it starts ("ends 31st of March").
  if (following.endsOn && following.endsOn < startsOn && !/\b20\d{2}\b/.test(nextWords)) {
    const endsOn = `${Number(following.endsOn.slice(0, 4)) + 1}${following.endsOn.slice(4)}`;
    following = { ...following, endsOn, ended: endsOn < today };
  }
  return current.ended ? { now: following, next: null } : { now: current, next: { ...following, startsOn } };
}

/** A price less a percentage, to the whole dollar. */
export function discounted(priceUSD: number, pct: number): number {
  return Math.round((priceUSD * (100 - pct)) / 100);
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

export function floorName(floor: number): string {
  return floor === 0 ? "ground floor" : `${ordinal(floor)} floor`;
}

export function sqft(sqm: number): number {
  return Math.round(sqm * SQFT_PER_SQM);
}

export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1].replace(/^./, (c) => c.toUpperCase())} ${y}`;
}

const STATUSES = ["available", "reserved", "sold"] as const;

export function buildFactPack(raw: RawFacts, today: string): FactPack {
  const schedule = offerSchedule(raw.promoBanner, today);
  // An offer whose last day has passed is not offered to anyone, whatever the banner still says
  // (unless a next offer has taken over from it: offerSchedule).
  const offer = schedule.now && !schedule.now.ended ? schedule.now : null;
  const nextOffer = offer ? schedule.next : null;
  // Every price as the website shows it: with the VAT in it while VAT is on (Niko, 28 Oct 2026).
  const vat = raw.vat ?? NO_VAT;
  const shown = (usd: number) => withVat(usd, vat);

  const tierName = (key: string | null | undefined) => raw.tiers.find((t) => t.key === (key || "standard"))?.name ?? "Standard";

  const units: UnitFact[] = raw.units.map((u) => {
    const status = (STATUSES as readonly string[]).includes(u.status) ? (u.status as UnitFact["status"]) : "sold";
    const open = status === "available";
    const q = encodeURIComponent(u.unitNumber);
    return {
      unitNumber: u.unitNumber,
      type: u.bedroomType,
      typeLine: unitTypeFor(u.bedroomType)?.line ?? u.bedroomType,
      floor: u.floor,
      floorName: floorName(u.floor),
      areaSqm: u.areaSqm,
      areaSqft: sqft(u.areaSqm),
      balconySqm: typeof u.balconySqm === "number" && u.balconySqm > 0 && u.balconySqm < u.areaSqm ? u.balconySqm : 0,
      balconySqft: typeof u.balconySqm === "number" && u.balconySqm > 0 && u.balconySqm < u.areaSqm ? sqft(u.balconySqm) : 0,
      terraceSqm: terraceOfRaw(u),
      terraceSqft: terraceOfRaw(u) > 0 ? sqft(terraceOfRaw(u)) : 0,
      priceUSD: shown(u.priceUSD),
      status,
      fullPaymentPriceUSD: open && offer?.fullPaymentPct != null ? discounted(shown(u.priceUSD), offer.fullPaymentPct) : null,
      planPriceUSD: open && offer?.planPct != null ? discounted(shown(u.priceUSD), offer.planPct) : null,
      link: `${SITE_URL}/residences?unit=${q}`,
      reserveLink: `${SITE_URL}/reserve?unit=${q}`,
      has3D: has3DModel(u.unitNumber),
      baseFinish: tierName(u.minPackageTier),
      // The price calculator's estimate for the home (lib/calculator monthlyFee), so "what's the service charge?" has
      // an answer for each home (Niko, 22 Dec 2026).
      feeLowUSD: monthlyFee(u.areaSqm)[0],
      feeHighUSD: monthlyFee(u.areaSqm)[1],
    };
  });

  const mortgageSteps = (raw.mortgage?.rows ?? []).map((r) => `${r.milestone}: ${r.option1} (${r.timeframe})`);
  const byCategory = (category: string) => raw.amenities.filter((a) => a.category === category).map((a) => a.name);
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

  return {
    today,
    units,
    offer,
    nextOffer,
    vat,
    reservationFeeUSD: RESERVATION_FEE_USD,
    finishes: raw.tiers.map((t) => ({
      name: t.name,
      ratePerSqm: shown(t.ratePerSqm),
      badge: t.badge ?? null,
      description: clean(t.description),
      includes: (t.features ?? []).map(clean).filter(Boolean),
      note: clean(t.note),
    })),
    extras: extrasFor(vat).map((e) => e.title),
    mortgage: raw.mortgage?.note || mortgageSteps.length ? { note: raw.mortgage?.note ?? "", steps: mortgageSteps } : null,
    serviceCharge: raw.serviceCharge?.description
      ? {
          description: raw.serviceCharge.description,
          covers: raw.serviceCharge.coveredItems ?? [],
          note: raw.serviceCharge.note ?? "",
          guide: clean(raw.serviceCharge.guide),
        }
      : null,
    amenities: {
      rooftop: byCategory("rooftop"),
      signature: byCategory("signature"),
      building: byCategory("building feature"),
      about: raw.amenities.filter((a) => clean(a.caption)).map((a) => ({ name: a.name, text: clean(a.caption) })),
    },
    rentals: rentalsFrom(raw.rentals),
    nearby: NEARBY_PLACES,
    completion: `${ESTIMATED_COMPLETION.monthName} ${ESTIMATED_COMPLETION.year} (an estimate)`,
    latestUpdate: raw.latestUpdate?.date
      ? { date: raw.latestUpdate.date, title: raw.latestUpdate.title ?? "", text: raw.latestUpdate.text ?? "" }
      : null,
    contact: raw.contact,
    address: `${POSTAL_ADDRESS.streetAddress}, ${POSTAL_ADDRESS.addressLocality}, Accra, Ghana`,
    links: {
      residences: `${SITE_URL}/residences`,
      reserve: `${SITE_URL}/reserve`,
      gallery: `${SITE_URL}/gallery`,
      amenities: `${SITE_URL}/amenities`,
      progress: `${SITE_URL}/progress`,
      contact: `${SITE_URL}/contact`,
      visit: `${SITE_URL}/visit`,
      map: googleMapsUrl(),
      invest: `${SITE_URL}/invest`,
      calculator: `${SITE_URL}/price-calculator`,
      abroad: `${SITE_URL}/buying-from-abroad`,
      about: `${SITE_URL}/about`,
      priceList: `${SITE_URL}/invest#price-list`,
    },
    typeLinks: typeLinksFor(units),
  };
}

/** The Invest page's rent ranges ("$900–$1,300/mo"), as it shows them ("$900–$1,300 a month"), with their figures. */
export function rentalsFrom(raw: RawFacts["rentals"]): RentalsFact | null {
  if (!raw) return null;
  const kinds: Array<[string, string | null | undefined]> = [
    ["Studio", raw.studioRange],
    ["1 bedroom", raw.oneBedroomRange],
    ["2 bedroom", raw.twoBedroomRange],
  ];
  const ranges = kinds.flatMap(([kind, range]) => {
    const text = (range ?? "").replace(/\s*\/\s*mo(?:nth)?\.?\s*$/i, "").trim();
    const m = /\$?\s?([\d,]+)\s*[–—-]\s*\$?\s?([\d,]+)/.exec(text);
    if (!m) return [];
    return [{ kind, text: `${text} a month`, low: Number(m[1].replace(/,/g, "")), high: Number(m[2].replace(/,/g, "")) }];
  });
  const yieldPct = typeof raw.projectedYieldPct === "number" && raw.projectedYieldPct > 0 ? raw.projectedYieldPct : null;
  return ranges.length || yieldPct != null ? { ranges, yieldPct } : null;
}

/** The words the Residences page takes for one kind of home (components/UnitFinder.tsx), and what to call them. */
const TYPE_LINKS: Array<[RegExp, string, string]> = [
  [/^studio/i, "studio", "studios"],
  [/^one\b/i, "1-bed", "one-bedroom homes"],
  [/^two\b/i, "2-bed", "two-bedroom homes"],
  [/^three\b/i, "3-bed", "three-bedroom homes"],
  [/penthouse/i, "penthouse", "penthouses"],
];

/** A link for each kind of home that still has one available: the Residences page showing only that kind, cheapest first. */
export function typeLinksFor(units: ReadonlyArray<{ type: string; status: string }>): Array<{ label: string; url: string }> {
  return TYPE_LINKS.filter(([kind]) => units.some((u) => kind.test(u.type) && u.status === "available")).map(([, word, label]) => ({
    label,
    url: `${SITE_URL}/residences?type=${word}`,
  }));
}

/** The kinds as a chat names them (Niko texts "1-bed", "2-bed"); the penthouse first, as a duplex penthouse is "3BR …". */
const CHAT_KINDS: Array<[RegExp, string, string]> = [
  [/penthouse/i, "penthouse", "penthouses"],
  [/^studio/i, "studio", "studios"],
  [/^one\b/i, "1-bed", "1-beds"],
  [/^two\b/i, "2-bed", "2-beds"],
  [/^three\b/i, "3-bed", "3-beds"],
];

/**
 * The Residences page with only the available homes of the cards' kind, cheapest first (?type=2-bed&status=available),
 * or every available home, cheapest first, when the cards are of several kinds. Sent after a chat's cards (Niko, 14 Dec
 * 2026: "make sure to add a link too to view all the available ones that someone asks for"). Pure.
 */
export function availableListLink(types: ReadonlyArray<string>): { url: string; label: string } {
  const kinds = new Set(types.map((t) => CHAT_KINDS.find(([kind]) => kind.test(t)) ?? null));
  const only = kinds.size === 1 ? [...kinds][0] : null;
  if (only) return { url: `${SITE_URL}/residences?type=${only[1]}&status=available`, label: only[2] };
  return { url: `${SITE_URL}/residences?status=available`, label: "homes" };
}

/**
 * The pack as the plain text Claude is given. Everything a reply may say is in here.
 * buyer: for someone asking us (the chat assistant, the replies to enquiries), not for ads: adds the rental guide
 * figures (to give only when asked) and the developer's past work.
 */
export function factPackText(pack: FactPack, opts: { buyer?: boolean } = {}): string {
  const lines: string[] = [];
  const add = (...more: string[]) => lines.push(...more);

  add(`TODAY: ${longDate(pack.today)}`, "");
  add(
    "THE BUILDING",
    `- The Lexington, ${pack.address}. Eight storeys of homes for sale: studios, one-, two- and three-bedroom apartments and duplex penthouses.`,
    // Niko, 14 Dec 2026, after a buyer asked for the GPS location and the assistant left it to him: "Why can't the
    // assistant look it up and serve it instead of asking me? ... it's on the website".
    ...(pack.links.map ? [`- Its pin on Google Maps, for anyone who asks where it is, for the location, GPS or directions: ${pack.links.map}`] : []),
    ...(pack.nearby?.length ? [`- The drive from the building, as the website gives it: ${pack.nearby.map((p) => `${p.place} ${p.time}`).join(", ")}.`] : []),
    `- Under construction. Estimated completion: ${pack.completion}.`,
    `- Photos of the building work so far: ${pack.links.progress}`,
    "- Floor plans: every home's plan is on the website (its link in the UNITS list; those marked \"has a 3D plan\" can be seen in 3D too). The homes are designed around natural light, cross ventilation and generous storage. Full drawings of any floor or unit are available on request: the team sends them.",
    ...(pack.links.about
      ? [
          opts.buyer
            ? `- Built by a family company, building in Ghana since the 1960s, three generations: the planning of Tema in the 1960s, MTN's headquarters in Accra, a resort and spa in Romania, showrooms in London, Accra and Abidjan, and a six-bedroom home in Shiashie. Their story: ${pack.links.about}`
            : `- Built by a family company, building in Ghana since the 1960s. Their story: ${pack.links.about}`,
        ]
      : [])
  );
  if (pack.latestUpdate) {
    add(`- Latest site update (${longDate(pack.latestUpdate.date)}): ${[pack.latestUpdate.title, pack.latestUpdate.text].filter(Boolean).join(". ")}`);
  }
  add("");

  if (pack.offer) {
    const o = pack.offer;
    add(`CURRENT OFFER (the website banner, word for word): "${o.text}"`);
    if (o.fullPaymentPct != null) add(`- Paying in full: ${o.fullPaymentPct}% off the list price (the "offer price, full payment" column below).`);
    if (o.planPct != null) {
      add(`- Payment plan${o.planMonths ? ` of up to ${o.planMonths} months` : ""}: ${o.planPct}% off the list price (the "offer price, plan" column below).`);
    }
    if (o.endsOn) add(`- Last day: ${longDate(o.endsOn)}.`);
    const n = pack.nextOffer;
    if (n) {
      const terms =
        n.fullPaymentPct != null && n.planPct != null
          ? `${n.fullPaymentPct}% off paying in full, or ${n.planPct}% off on a payment plan`
          : `"${n.text}"`;
      add(
        `- From ${longDate(n.startsOn)} the discounts are smaller: ${terms} (the website says so too). You may say this to show why the current offer is worth taking now; never work out prices for it.`
      );
    }
  } else {
    add("CURRENT OFFER: none is running now. Do not mention any discount.");
  }
  add("");

  add(
    "RESERVING",
    `- A reservation fee of ${formatUSD(pack.reservationFeeUSD)}${feeVatSuffix(pack.vat)} holds a residence: it is the standard deposit. Each available unit has its own reserve link below; the general one is ${pack.links.reserve}`,
    "- How it goes: they answer a few questions at the reserve link (about two minutes) and the reservation fee form is emailed to them straight away; a sales advisor agrees with them how they will pay and sends the bank details themselves; the residence is confirmed in writing and the payment receipt follows.",
    "- Card and bank-transfer deposit options are available on request.",
    "- Once they have reserved, each buyer has their own buyer portal on the website: their details for the agreement, their documents and payments in one place, with their home in 3D.",
    "- Prices, plans and availability can change; a purchase is governed only by the sale agreement the buyer signs.",
    ""
  );

  add(
    "SITE VISITS",
    "- Our team shows the site Monday to Saturday, 8am to 6pm (Accra time, GMT). A visit takes about an hour; it is a building site, so closed shoes are best.",
    `- Anyone can book a visit themselves, at a time that suits them: ${pack.links.visit}`,
    `- Someone abroad, or who can't come, can have a video tour instead: the team video calls them on WhatsApp and shows them round, on the same days and hours. They book it themselves here: ${pack.links.visit}?kind=video`
  );
  if (pack.visits) {
    const times = freeTimesText(pack.visits.free, pack.visits.nowMs, 7);
    add(times.length ? "- Free times in the next 7 days (Accra time), the only times you may book:" : "- No free times in the next 7 days: the team arranges one.", ...times);
  }
  add("");

  add("PAYING");
  if (pack.offer?.planPct != null) {
    add(
      `- In full, or on a payment plan${pack.offer.planMonths ? ` of up to ${pack.offer.planMonths} months` : ""}. The sales team sets out each buyer's payment schedule.`
    );
  } else {
    add("- In full or on a payment plan. The sales team sets out each buyer's payment schedule.");
  }
  if (pack.links.calculator) {
    add(`- On a plan the payments are monthly or quarterly. The price calculator works out the payments, and the building fee, for any home: ${pack.links.calculator}`);
  }
  add("- Every way of paying is flexible beyond the reservation: for a custom package (their own terms), the team works it out with them.");
  if (pack.mortgage) {
    add(`- Mortgage: ${pack.mortgage.note}${pack.mortgage.steps.length ? ` Steps: ${pack.mortgage.steps.join("; ")}.` : ""}`);
  }
  if (pack.links.invest) add(`- The How to Buy page (the offer, payment plans, the mortgage, the building fee): ${pack.links.invest}`);
  if (pack.links.priceList) add(`- Today's price list as a PDF, sent by email or WhatsApp from the form here: ${pack.links.priceList}`);
  if (pack.links.abroad) {
    add(`- Buying from abroad, step by step (a video tour, reserving and paying from abroad, the buyer portal, following the build): ${pack.links.abroad}`);
  }
  add("");

  if (pack.vat.on) {
    add(
      "PRICES AND VAT",
      `- Every price below (units, offer prices, finishes, parking and storage) is in US dollars and already INCLUDES VAT at ${pack.vat.rate}% (VAT 15%, NHIL 2.5%, GETFund 2.5%), exactly as the website shows it. Give these prices as they are; you may write "incl. VAT" after one. Never write "+ VAT", never add VAT again and never work out a price before VAT.`,
      `- The ${formatUSD(pack.reservationFeeUSD)} reservation fee includes VAT too ("${formatUSD(pack.reservationFeeUSD)} (VAT included)"). Whether or how it comes off the price is for the sales team to explain (no terms for that are given).`,
      ""
    );
  }
  add(`FINISHES (added to the list price, per square metre of the unit${pack.vat.on ? ", incl. VAT" : ""})`);
  pack.finishes.forEach((f, i) => {
    const what = [
      f.description ?? "",
      f.includes?.length ? `${i === 0 ? "Includes" : `Everything in ${pack.finishes[i - 1].name}, plus`}: ${f.includes.join("; ")}.` : "",
      f.note ?? "",
    ]
      .filter(Boolean)
      .join(" ");
    add(`- ${f.name}${f.badge ? ` (${f.badge})` : ""}: ${f.ratePerSqm > 0 ? `+${formatUSD(f.ratePerSqm)} per m²` : "included in the list price"}${what ? `. ${what}` : ""}`);
  });
  add("- The penthouses are sold with the Premium finish at least (already in their list price).", "");

  add("PARKING AND STORAGE", ...pack.extras.map((e) => `- ${e}`), "- All extras are also available on monthly rental.", "");

  add("AMENITIES (use exactly these names; nothing else is offered)");
  if (pack.amenities.rooftop.length) add(`- On the roof: ${pack.amenities.rooftop.join(", ")}. Nothing else is on the roof.`);
  if (pack.amenities.signature.length) add(`- Shared amenities: ${pack.amenities.signature.join(", ")}. (The swimming pool is NOT on the roof.)`);
  if (pack.amenities.building.length) add(`- In the building: ${pack.amenities.building.join(", ")}.`);
  for (const a of pack.amenities.about ?? []) add(`- ${a.name}: ${a.text}`);
  add("");

  // Niko, 22 Dec 2026, after "What's the service charge?" went to him: "you know the building management costs, so why
  // does it keep handing it over to me?". The guide figure and each home's estimate were on the website, not here.
  if (pack.serviceCharge) {
    add("SERVICE CHARGE (the monthly building management fee; also called the building fee or service charge)", `- ${pack.serviceCharge.description}`);
    if (pack.serviceCharge.covers.length) add(`- It covers: ${pack.serviceCharge.covers.join(", ")}.`);
    if (pack.serviceCharge.note) add(`- ${pack.serviceCharge.note}`);
    add(
      `- ${pack.serviceCharge.guide || `As a guide: about US$${FEE_PER_SQM.low}–${FEE_PER_SQM.high} per m² a month.`} Each home's estimate is in the UNITS list ("building fee a month" column), as the price calculator shows it${pack.links.calculator ? `: ${pack.links.calculator}` : "."}`,
      "- When they ask about the service charge or the building fee, the guide figure (and that home's estimate, when you know which home) is the answer: give it yourself. The exact amount is set each year with the building's approved budget. No handover: the team has nothing more to send.",
      ""
    );
  }

  if (opts.buyer && pack.rentals) {
    add("RENTING IT OUT (the How to Buy page's guide figures: give them only when they ask about renting it out, rent or returns)");
    add("- Once the building is finished, the in-house rentals team can let and manage the home for them.");
    if (pack.rentals.ranges.length) {
      add(`- Rent, as a guide (it depends on the home's size and where it is in the building): ${pack.rentals.ranges.map((r) => `${r.kind} ${r.text}`).join("; ")}.`);
    }
    if (pack.rentals.yieldPct != null) add(`- Projected rental yield: ${pack.rentals.yieldPct}% (a projection, not a promise).`);
    add(
      "- Nothing beyond these: no rent figures for the 3-bedroom homes or the penthouses (the website gives none), never that homes rent well or fast or are in demand, and never a promise of income or of the value going up.",
      ""
    );
  }

  add(
    `UNITS (only the ones marked available may be offered; prices in US dollars${pack.vat.on ? " incl. VAT" : ""}, Standard finish unless the unit says Premium)`,
    "unit | type | floor | size | list price | offer price, full payment | offer price, plan | building fee a month (est.) | status | link"
  );
  for (const u of pack.units) {
    add(
      [
        u.unitNumber,
        u.typeLine,
        u.floorName,
        `${u.areaSqm} m² (${u.areaSqft} sq ft)${u.balconySqm > 0 || u.terraceSqm > 0 ? ` total: ${u.areaSqm - u.balconySqm - u.terraceSqm} m² (${u.areaSqft - u.balconySqft - u.terraceSqft} sq ft) internal${u.balconySqm > 0 ? ` + a ${u.balconySqm} m² (${u.balconySqft} sq ft) balcony` : ""}${u.terraceSqm > 0 ? ` + a ${u.terraceSqm} m² (${u.terraceSqft} sq ft) roof terrace` : ""}` : ""}`,
        `${formatUSD(u.priceUSD)}${u.baseFinish !== "Standard" ? ` (${u.baseFinish} finish)` : ""}`,
        u.fullPaymentPriceUSD != null ? formatUSD(u.fullPaymentPriceUSD) : "-",
        u.planPriceUSD != null ? formatUSD(u.planPriceUSD) : "-",
        u.feeLowUSD != null && u.feeHighUSD != null ? `${formatUSD(u.feeLowUSD)}–${formatUSD(u.feeHighUSD)}` : "-",
        u.status,
        u.status === "available" ? `${u.link} (reserve: ${u.reserveLink})${u.has3D ? " (has a 3D plan)" : ""}` : "-",
      ].join(" | ")
    );
  }
  if (pack.typeLinks?.length) {
    add(`- One kind of home only, cheapest first: ${pack.typeLinks.map((t) => `${t.label} ${t.url}`).join(" · ")}`);
  }
  add("");

  add(
    "CONTACT",
    `- Phone and WhatsApp: ${pack.contact.phone}`,
    `- Email: ${pack.contact.email}`,
    `- Sales office: ${pack.contact.office}`,
    `- Pages: all residences ${pack.links.residences} · photos ${pack.links.gallery} · amenities ${pack.links.amenities} · contact ${pack.links.contact} · book a site visit ${pack.links.visit}${[
      pack.links.invest ? ` · how to buy ${pack.links.invest}` : "",
      pack.links.calculator ? ` · price calculator ${pack.links.calculator}` : "",
      pack.links.abroad ? ` · buying from abroad ${pack.links.abroad}` : "",
      pack.links.about ? ` · our story ${pack.links.about}` : "",
    ].join("")}`
  );

  return lines.filter((line, i, all) => !(line === "" && all[i - 1] === "")).join("\n");
}

// ---- the numbers a reply may contain (for the fact check) ------------------

/** Every dollar amount the pack holds or makes: prices, offer prices, fees, rates. */
export function allowedAmounts(pack: FactPack): Set<number> {
  const amounts = new Set<number>([pack.reservationFeeUSD]);
  // Only the homes still for sale: a sold or reserved home's price is no longer one to quote (Niko, 5 Nov 2026: "the two
  // studios are sold so we can't advertise more"; ads kept saying "from $86,400" because the sold studio's price still counted).
  for (const u of pack.units.filter((x) => x.status === "available")) {
    amounts.add(u.priceUSD);
    if (u.fullPaymentPriceUSD != null) amounts.add(u.fullPaymentPriceUSD);
    if (u.planPriceUSD != null) amounts.add(u.planPriceUSD);
    // Its building fee estimate, as the price calculator shows it (22 Dec 2026).
    if (u.feeLowUSD != null) amounts.add(u.feeLowUSD);
    if (u.feeHighUSD != null) amounts.add(u.feeHighUSD);
  }
  // The building fee's guide figure: about US$1–2 per m² a month.
  if (pack.serviceCharge) for (const n of [FEE_PER_SQM.low, FEE_PER_SQM.high]) amounts.add(n);
  for (const f of pack.finishes) amounts.add(f.ratePerSqm);
  for (const e of pack.extras) for (const m of e.matchAll(/\$([\d,]+)/g)) amounts.add(Number(m[1].replace(/,/g, "")));
  for (const step of pack.mortgage?.steps ?? []) for (const m of step.matchAll(/\$([\d,]+)/g)) amounts.add(Number(m[1].replace(/,/g, "")));
  return amounts;
}

/**
 * The rental guide's figures: the rents a month and the projected yield. A reply may give them only to someone who asked
 * about renting out (asksAboutRenting); everywhere else they stay "not a figure the website shows".
 */
export function rentalFigures(pack: FactPack): { amounts: number[]; pcts: number[] } {
  const r = pack.rentals;
  if (!r) return { amounts: [], pcts: [] };
  return { amounts: r.ranges.flatMap((x) => [x.low, x.high]), pcts: r.yieldPct != null ? [r.yieldPct] : [] };
}

/**
 * The kinds of home none of which is still for sale, as the words an ad would use ("studio" once both studios were sold,
 * 4 Nov 2026). The ads may not offer them until there are new ones.
 */
export function soldOutWords(pack: FactPack): string[] {
  const kinds: Array<[RegExp, string]> = [
    [/studio/i, "studio"],
    [/penthouse/i, "penthouse"],
  ];
  return kinds
    .filter(([kind]) => pack.units.some((u) => kind.test(u.type)) && !pack.units.some((u) => kind.test(u.type) && u.status === "available"))
    .map(([, word]) => word);
}

/** Every percentage the pack holds: the offer's (and the next offer's), and the mortgage terms'. */
export function allowedPercents(pack: FactPack): Set<number> {
  const pcts = new Set<number>([100]);
  for (const o of [pack.offer, pack.nextOffer]) {
    if (o?.fullPaymentPct != null) pcts.add(o.fullPaymentPct);
    if (o?.planPct != null) pcts.add(o.planPct);
  }
  // While VAT is on, its rate and its parts may be named.
  if (pack.vat.on) for (const p of [pack.vat.rate, 15, 2.5]) pcts.add(p);
  const mortgageText = [pack.mortgage?.note ?? "", ...(pack.mortgage?.steps ?? [])].join(" ");
  for (const m of mortgageText.matchAll(/(\d+(?:\.\d+)?)\s*%/g)) pcts.add(Number(m[1]));
  return pcts;
}

// A unit record's roof terrace (m2), when it says so and it fits in the listed size with the balcony (18 Nov 2026, PH2b).
function terraceOfRaw(u: { areaSqm: number; balconySqm?: number | null; terraceSqm?: number | null }): number {
  const b = typeof u.balconySqm === "number" && u.balconySqm > 0 && u.balconySqm < u.areaSqm ? u.balconySqm : 0;
  const t = u.terraceSqm;
  return typeof t === "number" && t > 0 && t + b < u.areaSqm ? t : 0;
}

/** Every size the pack holds, in m² and in sq ft (the unit sizes and the storage ranges). */
export function allowedAreas(pack: FactPack): { sqm: Set<number>; sqft: Set<number> } {
  const sqm = new Set<number>();
  const sqftSet = new Set<number>();
  for (const u of pack.units.filter((x) => x.status === "available")) {
    sqm.add(u.areaSqm);
    sqftSet.add(u.areaSqft);
    if (u.balconySqm > 0 || u.terraceSqm > 0) {
      // The internal area, the balcony and the roof terrace are sizes the website shows too.
      sqm.add(u.areaSqm - u.balconySqm - u.terraceSqm);
      sqftSet.add(u.areaSqft - u.balconySqft - u.terraceSqft);
      sqftSet.add(sqft(u.areaSqm - u.balconySqm - u.terraceSqm));
      if (u.balconySqm > 0) { sqm.add(u.balconySqm); sqftSet.add(u.balconySqft); }
      if (u.terraceSqm > 0) { sqm.add(u.terraceSqm); sqftSet.add(u.terraceSqft); }
    }
  }
  for (const e of pack.extras) for (const m of e.matchAll(/(\d+)[–-](\d+)\s*sqm/g)) [m[1], m[2]].forEach((n) => sqm.add(Number(n)));
  return { sqm, sqft: sqftSet };
}
