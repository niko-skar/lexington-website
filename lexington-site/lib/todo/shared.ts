// The site to-do list (/todo): what an item looks like, shared by the server and the phone page.
// Niko (22 Oct 2026): "a to do list for the construction where I can take a picture of something
// on the site and leave a comment, then share only that page with my foreman who can tick off
// when things are done" -- an app on his iPhone and the foreman's Android, both live at once.

/** Floors as the as-built record names them (ground to 7th, then the roof), plus the yard. */
export const AREAS = ["Ground", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "Roof", "Outside"] as const;
export type Area = (typeof AREAS)[number];

export const areaLabel = (area: string | null | undefined) =>
  !area ? "No floor given" : area === "Ground" ? "Ground floor" : area === "Roof" || area === "Outside" ? area : `${area} floor`;

/**
 * The lists: the site (shared with the foreman), the house, and Niko's own (23 Nov 2026: "make me a separate to do list
 * only for me for things to do when out, or give me the options to put tags on it, so to do when out, computer work.
 * etc."). The house and his own are the office's only, never shown to a site login.
 */
export const LISTS = ["site", "house", "mine"] as const;
export type TodoList = (typeof LISTS)[number];
const LIST_LABELS: Record<TodoList, string> = { site: "Site to-do", house: "House to-do", mine: "My to-do" };
export const listLabel = (list: TodoList) => LIST_LABELS[list] ?? LIST_LABELS.site;

export const MAX_TEXT = 600;
export const MAX_NOTE = 300;

/**
 * Tags on his own list (one per job): these to start with, and any he makes himself. The list shows a group for each,
 * and a row of them on top to show one only (what's left to do when out, say).
 */
export const STARTER_TAGS = ["When out", "Computer work", "Calls"] as const;
export const MAX_TAG = 30;
/** A tag as kept: one line, single spaces. */
export const tidyTag = (value: string) => value.replace(/\s+/g, " ").trim();
export const sameTag = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** The tags to offer on his own list: the starter ones, then the others its jobs carry (A to Z). */
export function tagsOn(tasks: TodoTask[]): string[] {
  const out: string[] = [...STARTER_TAGS];
  const own = tasks
    .filter((t) => t.list === "mine" && t.tag)
    .map((t) => t.tag as string)
    .sort((a, b) => a.localeCompare(b));
  for (const tag of own) if (!out.some((t) => sameTag(t, tag))) out.push(tag);
  return out;
}
/** How many of these jobs carry each tag, in the order tagsOn gives (tags no job carries left out). */
export function countTags(tasks: TodoTask[], tags = tagsOn(tasks)): [string, number][] {
  return tags.map((tag): [string, number] => [tag, tasks.filter((t) => sameTag(t.tag, tag)).length]).filter(([, n]) => n > 0);
}

export interface TodoTask {
  id: string;
  /** Jobs saved before the house list existed have no list: they are site jobs. */
  list: TodoList;
  text: string;
  area: string | null;
  /** On his own list: the job's tag ("When out", "Computer work", one of his own), or none. */
  tag: string | null;
  urgent: boolean;
  status: "open" | "done";
  createdAt: string;
  createdBy: string;
  /** Who added it: "office", or a site login's account id (they may change or delete their own). */
  createdById: string | null;
  photoUrl: string | null;
  doneAt: string | null;
  doneBy: string | null;
  doneNote: string | null;
  /** A photo of the finished work, taken when (or after) it was ticked. */
  fixUrl: string | null;
  updatedAt: string;
}

/**
 * The parts of the site app (one home-screen app that opens on its home page, 30 Oct 2026). The office
 * opens all of them; a site login opens what the office ticked for it (Niko: "I can change or add or
 * remove as I please"), and never the expenses (money) or the alerts (Niko's enquiries, leads and
 * messages). To-do, Store, Expenses and Alerts are drawn in the one page; the roll call's three parts
 * (Today, Payday, Workers) are its own page, /todo/rollcall (lib/rollcall).
 */
export const SECTIONS = ["todo", "store", "expenses", "alerts", "rollcall", "payday", "workers", "concrete", "buyers", "steel", "suppliers", "spending", "orders", "cashflow", "analysis", "filings", "market", "asbuilt", "visits", "updates", "prospects", "whatsapp"] as const;
export type Section = (typeof SECTIONS)[number];
/**
 * Concrete (the trucks on pour days, lib/concrete, 30 Oct 2026), Buyers (their payments and receipts,
 * lib/buyers, the office only, 31 Oct 2026) and Steel (the tons bought and installed, and what the steel
 * benders are owed, lib/steel, the office only, 2 Nov 2026) and Suppliers (QuickBooks' suppliers and their bills,
 * lib/suppliers, the office only, 2 Nov 2026) and Spending (QuickBooks' transactions with the app's own, by cost type,
 * floor, supplier and month, lib/spending, the office only, 3 Nov 2026) are drawn in the one page too, and so are the
 * purchase orders (lib/orders) and the cash flow (lib/cashflow), the office only, 5 Nov 2026, and the analysis (how
 * the money's going and every material bought, counted, lib/analysis, the office only, 7 Nov 2026). The as-built
 * record (every floor as drawn and as measured, lib/asbuilt, the office only) moved in from the admin pages on
 * 10 Nov 2026 (Niko: "put the as build dimensions for the building onto the app as well"). Site visits (who is coming to
 * see the site, booked by the visitors themselves, lib/siteVisits, the office only) came on 11 Nov 2026, and Site updates
 * (the progress reporter: site photos to the website's Construction Progress page, Facebook and Instagram,
 * lib/agents/progress, the office only) the same day (Niko: "make me the site update thing from the website and put it
 * on the app under asbuilt"): next to As-built on the laptop's rail. The prospects (the CRM, lib/crm, until then only
 * on the admin pages) came in on 19 Nov 2026 beside the site visits, the two of them one place on the bar, Customers,
 * where Visits was (Niko: "add the CRM into the ERP app, change visits to customers and put the crm inside of that along
 * with the existing site visit stuff"), and a login can open Customers alone (Rahma's).
 */
export const PAGE_SECTIONS = ["todo", "store", "prospects", "whatsapp", "visits", "expenses", "alerts", "concrete", "buyers", "steel", "asbuilt", "updates", "suppliers", "spending", "orders", "cashflow", "analysis", "filings", "market"] as const;
export type PageSection = (typeof PAGE_SECTIONS)[number];
export const isPageSection = (section: string): section is PageSection => (PAGE_SECTIONS as readonly string[]).includes(section);
/**
 * Finance (Niko, 5 Nov 2026: "turn expenses into finance and house everything finance related in there"): one place
 * on the bar for the money parts, each a tab of it, in this order. Market (The Lexington next to the other new buildings
 * for sale in Accra, lib/market, 18 Dec 2026) is its last tab: the office only, like the rest of Finance.
 */
export const FINANCE_SECTIONS = ["expenses", "orders", "suppliers", "cashflow", "spending", "analysis", "buyers", "filings", "market"] as const;
export type FinanceSection = (typeof FINANCE_SECTIONS)[number];
export const isFinance = (section: string): section is FinanceSection => (FINANCE_SECTIONS as readonly string[]).includes(section);
/**
 * Customers (19 Nov 2026): the prospects and the site visits, one place on the bar with a tab for each; and since
 * 15 Dec 2026 the chats on The Lexington's WhatsApp number (Niko: "i want to see all the chats that the new phone number
 * is responding to ... all in one place").
 */
export const CUSTOMER_SECTIONS = ["prospects", "whatsapp", "visits"] as const;
export type CustomerSection = (typeof CUSTOMER_SECTIONS)[number];
export const isCustomers = (section: string): section is CustomerSection => (CUSTOMER_SECTIONS as readonly string[]).includes(section);
export type SiteSection = Exclude<Section, "expenses" | "alerts" | "buyers" | "steel" | "suppliers" | "spending" | "orders" | "cashflow" | "analysis" | "filings" | "market" | "asbuilt" | "updates">;
/**
 * What the office can tick for a login (the foreman, a storekeeper, the roll call clerk, someone in sales). Customers is
 * one tick that opens all of its parts (the prospects, the WhatsApp chats and the site visits): a login has all or none.
 */
export const SITE_SECTIONS: readonly SiteSection[] = ["todo", "store", "rollcall", "payday", "workers", "concrete", "prospects", "whatsapp", "visits"];
/** A login's parts as ticked, with Customers' parts kept together (a login with Customers since before 15 Dec 2026 gets WhatsApp too). */
export function withCustomersTogether<T extends string>(sections: T[]): T[] {
  const customers = sections.some((s) => isCustomers(s));
  const rest = sections.filter((s) => !isCustomers(s));
  return customers ? ([...rest, ...CUSTOMER_SECTIONS] as T[]) : rest;
}
const HREF: Record<Section, string> = {
  todo: "/todo/jobs",
  store: "/todo/store",
  expenses: "/todo/expenses",
  alerts: "/todo/alerts",
  rollcall: "/todo/rollcall#today",
  payday: "/todo/rollcall#week",
  workers: "/todo/rollcall#workers",
  concrete: "/todo/concrete",
  buyers: "/todo/buyers",
  steel: "/todo/steel",
  suppliers: "/todo/suppliers",
  spending: "/todo/spending",
  orders: "/todo/orders",
  cashflow: "/todo/cashflow",
  analysis: "/todo/analysis",
  filings: "/todo/filings",
  market: "/todo/market",
  asbuilt: "/todo/asbuilt",
  visits: "/todo/visits",
  updates: "/todo/updates",
  prospects: "/todo/customers",
  whatsapp: "/todo/whatsapp",
};
export const sectionHref = (section: Section) => HREF[section];
/** A prospect's page in the app (the CRM's /admin/crm/<id> on the admin pages). */
export const prospectHref = (id: string) => `/todo/customers/${encodeURIComponent(id)}`;
const PROSPECT_PATH_RE = /^\/todo\/customers\/([A-Za-z0-9_.-]{1,80})\/?$/;
/** The prospect an app address opens, if it's one's page. */
export const prospectOfPath = (path: string): string | null => PROSPECT_PATH_RE.exec(path)?.[1] ?? null;
const SECTION_NAMES: Record<Section, string> = {
  todo: "To-do",
  store: "Store",
  expenses: "Expenses",
  alerts: "Alerts",
  rollcall: "Roll call",
  payday: "Payday",
  workers: "Workers",
  concrete: "Concrete",
  buyers: "Buyers",
  steel: "Steel",
  suppliers: "Suppliers",
  spending: "Spending",
  orders: "Orders",
  cashflow: "Cash flow",
  analysis: "Analysis",
  filings: "Tax & filings",
  market: "Market",
  asbuilt: "As-built",
  visits: "Site visits",
  updates: "Site updates",
  prospects: "Prospects",
  whatsapp: "WhatsApp",
};
export const sectionName = (section: Section) => SECTION_NAMES[section];
/** Where a sign-in from the app may send someone back to. */
export const APP_PAGES: readonly string[] = [
  "/todo",
  "/todo/jobs",
  "/todo/store",
  "/todo/expenses",
  "/todo/alerts",
  "/todo/rollcall",
  "/todo/concrete",
  "/todo/buyers",
  "/todo/steel",
  "/todo/suppliers",
  "/todo/spending",
  "/todo/orders",
  "/todo/cashflow",
  "/todo/analysis",
  "/todo/filings",
  "/todo/market",
  "/todo/asbuilt",
  "/todo/updates",
  "/todo/visits",
  "/todo/customers",
  "/todo/whatsapp",
];
/** An app page a sign-in may send someone back to: one of the above, or a prospect's page. */
export const isAppPage = (path: string) => APP_PAGES.includes(path) || prospectOfPath(path) !== null;

/** Who is using the page: Niko and other admins add and delete; a "site" login (the foreman) ticks. */
export interface TodoMe {
  kind: "admin" | "site";
  /** The site login's account id; "office" for the office. */
  id: string;
  name: string;
  sections: Section[];
}

export interface SiteAccount {
  id: string;
  name: string;
  email: string;
  sections: SiteSection[];
}

/** A smaller copy of a stored photo from Sanity's image CDN (it resizes on the fly); the phone's own copy of one still uploading as it is. */
export const photoAt = (url: string, width: number) => (url.startsWith("blob:") ? url : `${url}?w=${width}&fit=max&auto=format&q=72`);
