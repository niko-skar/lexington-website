import type { Image } from "sanity";

export type UnitStatus = "available" | "reserved" | "sold";

export type BedroomType = "Studio" | "One Bedroom" | "Two Bedroom" | "Three Bedroom" | "3BR Duplex Penthouse";

export type PackageTierKey = "standard" | "premium" | "premiumplus";

export interface Unit {
  _id: string;
  unitNumber: string;
  floor: number;
  bedroomType: BedroomType;
  // The size the list shows: the inside of the home plus its balcony.
  areaSqm: number;
  // How much of areaSqm is balcony. Absent when the home has none or its size is not known.
  balconySqm?: number;
  // How much of areaSqm is roof terrace (PH2b). Absent when the home has none.
  terraceSqm?: number;
  priceUSD: number;
  status: UnitStatus;
  notes?: string;
  // Absent means "standard" — most units. Penthouses set this to
  // "premium" since they never drop to the Standard finish.
  minPackageTier?: PackageTierKey;
  // Per-unit overrides, editable in Studio. Absent means "fall back to
  // the shared plan matched by bedroom type / floor" — see lib logic
  // in the residences page and UnitFinder.
  floorPlans?: GalleryImage[];
  locationPlan?: UnitLocationPlan;
}

export interface PackageTier {
  key: PackageTierKey;
  name: string;
  ratePerSqm: number;
  badge?: string;
  description?: string;
  features: string[];
  note?: string;
}

export interface PackageTiers {
  _id: string;
  tiers: PackageTier[];
}

export type GalleryCategory =
  | "exterior"
  | "interior"
  | "amenity"
  | "floorplan"
  | "family"
  | "progress";

export interface GalleryImage {
  _id: string;
  image: Image;
  alt: string;
  category: GalleryCategory;
  order: number;
}

export type AmenityCategory = "rooftop" | "signature" | "building feature";

export interface Amenity {
  _id: string;
  name: string;
  category: AmenityCategory;
  order: number;
  image?: Image;
  caption?: string;
}

export interface FamilyMember {
  _id: string;
  name: string;
  years: string;
  bio: string;
  photo?: Image;
  order: number;
}

export interface SelfFinanceRow {
  milestone: string;
  timeframe: string;
  option1: string;
  option2?: string;
}

export interface UpfrontDiscountTier {
  upfrontPayment: string;
  discount: string;
}

export interface MortgageRow {
  milestone: string;
  timeframe: string;
  option1: string;
}

export interface FinancingPlan {
  _id: string;
  selfFinanceRows: SelfFinanceRow[];
  /** No longer shown (17 Nov 2026): the Invest page's Discounts table follows the offer in Site settings. */
  upfrontDiscountTiers?: UpfrontDiscountTier[];
  mortgageRows: MortgageRow[];
  mortgageNote: string;
  buyToRent: {
    /** A month, e.g. "$850–$1,250/mo" (added 24 Nov 2026; may be missing). */
    studioRange?: string;
    oneBedroomRange: string;
    twoBedroomRange: string;
    projectedYieldPct: number;
  };
  serviceCharge: {
    description: string;
    coveredItems: string[];
    note: string;
    /** A small guide figure under the note (added 24 Nov 2026; may be missing). */
    guide?: string;
  };
}

export interface PageIntroContent {
  eyebrow: string;
  title: string;
  lede?: string;
}

export interface SiteSettings {
  _id: string;
  /** The offer, and the one that takes over the day after its last day (lib/agents/factsCore.ts offerSchedule). */
  promoBanner?: { enabled: boolean; message: string; next?: string | null };
  /** VAT on prices (see lib/vat.ts): off until The Lexington is VAT-registered. */
  vat?: { on?: boolean | null; rate?: number | null } | null;
  contactPhone: string;
  /** The number the site's WhatsApp buttons open; empty = contactPhone (lib/format.ts whatsappNumberOf). */
  whatsappPhone?: string | null;
  contactEmail: string;
  notificationEmail: string;
  officeAddress: string;
  disclaimer: string;
  heroEyebrow: string;
  heroTitle: string;
  heroLede: string;
  residencesIntro: PageIntroContent;
  amenitiesIntro: PageIntroContent;
  galleryIntro: PageIntroContent;
  progressIntro: PageIntroContent;
  investIntro: PageIntroContent;
  aboutIntro: PageIntroContent;
  contactIntro: PageIntroContent;
}

export interface UnitLocationPlan {
  _id: string;
  floor: number;
  units: string[];
  image: Image;
}

export interface ConstructionUpdate {
  _id: string;
  image: Image;
  alt: string;
  stage: string;
  order: number;
}

/** A site update posted with the progress reporter (newest shown at the top of /progress). */
export interface ProgressReport {
  _id: string;
  date: string;
  title: string;
  text?: string;
  stage?: string;
  photos: Array<{ _key: string; image: Image; alt: string }>;
  facebookUrl?: string;
  instagramUrl?: string;
}
