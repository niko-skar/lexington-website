import "server-only";

import { FLOORS } from "@/lib/expenses/shared";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { BUY_PREFIX, CHECK_PREFIX, EXPENSE_PREFIX, isId, ITEM_PREFIX, MOVE_PREFIX, newId, ORDER_PREFIX, TOOL_OUT_PREFIX, TOOL_PREFIX, TOOL_REPAIR_PREFIX } from "@/lib/site/ids";
import { cleanPhotoRef, cleanText, dropPhoto, photoRef, TodoError } from "@/lib/todo/server";
import type { TodoMe } from "@/lib/todo/shared";
import { guessCategory, guessItemTrade, isStoreCategory, type StoreCategory } from "./categories";
import { CHECK_FIELDS, toCheck, type RawCheck } from "./checks";
import { newReview } from "./doublesCheck";
import {
  MAX_ITEM_NAME,
  MAX_MOVE_NOTE,
  MAX_UNIT,
  isTrade,
  UNDO_MINUTES,
  type MoveKind,
  type StoreData,
  type StoreEntry,
  type StoreItem,
  type StoreTool,
  type Trade,
} from "./shared";
import { expectedLines, openArrivals, untie } from "./deliveriesServer";
import { GOT_DAYS } from "./shopping";
import { BUY_FIELDS, toBuy, type RawBuy } from "./shoppingServer";
import { OUT_FIELDS, REPAIR_FIELDS, REVIEW_FIELDS, TOOL_FIELDS, toOut, toRepair, type RawOut, type RawRepair } from "./tools";
import { pickedWorker } from "./workers";

// The stock is never stored: it is always added up from what moved, so correcting or deleting a
// purchase (in the expenses) or a wrong take-out puts the number right by itself.
//   bought   -- paid Material expenses marked "into the store room" (not the lines paying for a check-in below)
//   in       -- stock the office adds by hand (e.g. bought before the store existed)
//   back     -- brought back to the store
//   out      -- taken out (always with a photo of what went)
//   count    -- a count: the difference between the shelf and the record at that moment
//   arrived  -- a delivery checked in at the store door (lib/store/deliveries.ts): its diff (nothing more when what
//               was paid for came, less when some didn't, all of it when nobody has paid for it yet)

type Totals = { bought: number; added: number; back: number; taken: number; adjusted: number };
type RawItem = Omit<StoreItem, "level"> & Totals;
type RawMove = Omit<StoreEntry, "mine"> & { byId?: string };

const ITEM_FIELDS = `{
  "id": _id,
  "name": coalesce(name, ""),
  "unit": coalesce(unit, "pcs"),
  "stocked": coalesce(stocked, true),
  "low": low,
  "reorderQty": reorderQty,
  "reorderDismissed": coalesce(reorderDismissed, false),
  "reorderGot": reorderGot{ at, by },
  "photoUrl": photo.asset->url,
  "category": category,
  "trade": trade,
  "review": ${REVIEW_FIELDS},
  "bought": coalesce(math::sum(*[_type == "siteExpense" && string::startsWith(_id, $expensePrefix) && itemId == ^._id && toStore == true && !defined(alreadyIn)].qty), 0)
    + coalesce(math::sum(*[_type == "siteExpense" && string::startsWith(_id, $expensePrefix) && ^._id in moreLines[toStore == true && !defined(alreadyIn)].itemId]{ "q": math::sum(moreLines[itemId == ^.^._id && toStore == true && !defined(alreadyIn)].qty) }.q), 0),
  "added": coalesce(math::sum(*[_type == "storeMove" && itemId == ^._id && kind == "in"].qty), 0),
  "back": coalesce(math::sum(*[_type == "storeMove" && itemId == ^._id && kind == "back"].qty), 0),
  "taken": coalesce(math::sum(*[_type == "storeMove" && itemId == ^._id && kind == "out"].qty), 0),
  "adjusted": coalesce(math::sum(*[_type == "storeMove" && itemId == ^._id && kind in ["count", "arrived"]].diff), 0),
  "lastCountAt": *[_type == "storeMove" && itemId == ^._id && kind == "count"] | order(at desc)[0].at
}`;
const MOVE_FIELDS = `{
  "id": _id, kind, itemId, qty, "diff": diff, "opening": coalesce(opening, false), "floor": floor, "person": person, "workerId": workerId,
  "note": coalesce(note, ""), "photoUrl": photo.asset->url, at, "by": coalesce(by, ""), byId, "expected": expected, "ref": ref
}`;
const BOUGHT_FIELDS = `{
  "id": _id, "kind": "bought", itemId, qty, "diff": null, "floor": floor, "person": null, "note": "", "photoUrl": null, date,
  "at": createdAt, "by": coalesce(createdBy, ""), supplier, amount, "paidOnly": defined(alreadyIn)
}`;
// An entry's more materials into the store room, each as its own "bought" line (the receipt's total is the entry's).
const MORE_BOUGHT_FIELDS = `{
  "id": _id, floor, date, "at": createdAt, "by": coalesce(createdBy, ""), supplier,
  "lines": moreLines[toStore == true]{ _key, itemId, qty, "paidOnly": defined(alreadyIn) }
}`;
type RawMoreBought = { id: string; floor: string | null; date: string; at: string; by: string; supplier?: string; lines: { _key: string; itemId: string; qty: number; paidOnly?: boolean }[] | null };
const moreBought = (rows: RawMoreBought[], itemId?: string): RawMove[] =>
  rows.flatMap((r) =>
    (r.lines ?? [])
      .filter((l) => !itemId || l.itemId === itemId)
      .map((l) => ({ id: `${r.id}:${l._key}`, kind: "bought" as const, itemId: l.itemId, qty: l.qty, diff: null, floor: r.floor, person: null, note: "", photoUrl: null, date: r.date, at: r.at, by: r.by, supplier: r.supplier, paidOnly: !!l.paidOnly }))
  );
const params = { itemPrefix: ITEM_PREFIX, movePrefix: MOVE_PREFIX, expensePrefix: EXPENSE_PREFIX };

const round = (n: number) => Math.round(n * 1000) / 1000;

function withLevel({ bought, added, back, taken, adjusted, ...item }: RawItem): StoreItem {
  return { ...item, level: round(bought + added + back - taken + adjusted) };
}

/** A site login never sees what was paid or to whom. */
function toEntry(me: TodoMe, { byId, ...raw }: RawMove): StoreEntry {
  const entry: StoreEntry = { ...raw, mine: !!byId && byId === me.id };
  if (me.kind !== "admin") {
    delete entry.supplier;
    delete entry.amount;
  }
  return entry;
}

/** Moves and purchases, newest first, as far back as both lists reach. */
function history(me: TodoMe, moves: RawMove[], bought: RawMove[], moveCap: number, boughtCap: number): StoreEntry[] {
  const reach = [moves.length === moveCap ? moves[moves.length - 1]?.at : "", bought.length === boughtCap ? bought[bought.length - 1]?.at : ""]
    .filter(Boolean)
    .sort()
    .pop();
  return [...moves, ...bought]
    .filter((e) => e.at && (!reach || e.at >= reach))
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((e) => toEntry(me, e));
}

/** "No need to reorder", and "got" on the shopping list, last until the item is restocked above its reorder point. */
async function clearStaleDismissals(items: StoreItem[]): Promise<void> {
  const stale = items.filter((i) => (i.reorderDismissed || i.reorderGot) && (i.low === null || i.level > i.low));
  if (!stale.length) return;
  const tx = getBuyersClient().transaction();
  for (const i of stale) tx.patch(i.id, (p) => p.set({ reorderDismissed: false }).unset(["reorderGot"]));
  try {
    await tx.commit();
    for (const i of stale) {
      i.reorderDismissed = false;
      i.reorderGot = null;
    }
  } catch (error) {
    console.error("[store] clearing reorder dismissals failed:", error instanceof Error ? error.message : error);
  }
}

/* ---------- reading ---------- */

/**
 * The whole store room in one look: stock, what moved, the tools with every take-out still open
 * (and the last week's), and the last month of opening and closing photos.
 */
export async function getStore(me: TodoMe): Promise<StoreData> {
  const day = 86_400_000;
  const data = await getBuyersClient().fetch<{
    items: RawItem[];
    moves: RawMove[];
    bought: RawMove[];
    boughtMore: RawMoreBought[];
    tools: StoreTool[];
    outsOpen: RawOut[];
    outsDone: RawOut[];
    repairs: RawRepair[];
    checks: RawCheck[];
    buys: RawBuy[];
    orders: Array<{ number: string; lines: Array<{ buyId?: string | null; itemId?: string | null }> | null }>;
  }>(
    `{
      "items": *[_type == "storeItem" && string::startsWith(_id, $itemPrefix)] | order(lower(name) asc) ${ITEM_FIELDS},
      "buys": *[_type == "storeBuy" && string::startsWith(_id, $buyPrefix) && (!defined(gotAt) || gotAt >= $gotSince)] | order(at desc)[0...300] ${BUY_FIELDS},
      "moves": *[_type == "storeMove" && string::startsWith(_id, $movePrefix)] | order(at desc)[0...200] ${MOVE_FIELDS},
      "bought": *[_type == "siteExpense" && string::startsWith(_id, $expensePrefix) && toStore == true && defined(itemId)] | order(createdAt desc)[0...100] ${BOUGHT_FIELDS},
      "boughtMore": *[_type == "siteExpense" && string::startsWith(_id, $expensePrefix) && count(moreLines[toStore == true]) > 0] | order(createdAt desc)[0...100] ${MORE_BOUGHT_FIELDS},
      "tools": *[_type == "storeTool" && string::startsWith(_id, $toolPrefix)] | order(lower(name) asc) ${TOOL_FIELDS},
      "outsOpen": *[_type == "toolOut" && string::startsWith(_id, $outPrefix) && !defined(closedAt)] | order(at desc)[0...500] ${OUT_FIELDS},
      "outsDone": *[_type == "toolOut" && string::startsWith(_id, $outPrefix) && defined(closedAt) && at >= $weekAgo] | order(at desc)[0...300] ${OUT_FIELDS},
      "repairs": *[_type == "toolRepair" && string::startsWith(_id, $repairPrefix) && (state in ["waiting", "away"] || closedAt >= $monthAgo)] | order(at desc)[0...300] ${REPAIR_FIELDS},
      "checks": *[_type == "storeCheck" && string::startsWith(_id, $checkPrefix) && at >= $monthAgo] | order(at desc)[0...200] ${CHECK_FIELDS},
      "orders": *[_type == "purchaseOrder" && string::startsWith(_id, $orderPrefix) && status == "planned"][0...200]{ number, "lines": lines[]{ buyId, itemId } }
    }`,
    {
      ...params,
      toolPrefix: TOOL_PREFIX,
      outPrefix: TOOL_OUT_PREFIX,
      repairPrefix: TOOL_REPAIR_PREFIX,
      checkPrefix: CHECK_PREFIX,
      buyPrefix: BUY_PREFIX,
      orderPrefix: ORDER_PREFIX,
      gotSince: new Date(Date.now() - GOT_DAYS * day).toISOString(),
      weekAgo: new Date(Date.now() - 8 * day).toISOString(),
      monthAgo: new Date(Date.now() - 31 * day).toISOString(),
    }
  );
  const items = data.items.map(withLevel);
  await clearStaleDismissals(items);
  const known = new Set(items.map((i) => i.id));
  const tools = data.tools;
  if (me.kind !== "admin") for (const x of [...items, ...tools]) delete x.review;
  // A take-out closed (or opened again) while this was read can show up in both halves: once only.
  const seen = new Set<string>();
  const outs = [...data.outsOpen, ...data.outsDone].filter((o) => !seen.has(o.id) && !!seen.add(o.id));
  // What's to come in at the store door, and (the office's expense form) what came in not paid for yet.
  const [expected, arrivals] = await Promise.all([expectedLines(me, items), me.kind === "admin" ? openArrivals() : Promise.resolve(undefined)]);
  return {
    items,
    history: history(
      me,
      data.moves,
      [...data.bought, ...moreBought(data.boughtMore)].filter((b) => known.has(b.itemId)),
      200,
      100 + moreBought(data.boughtMore).length
    ),
    tools,
    toolOuts: outs.sort((a, b) => b.at.localeCompare(a.at)).map((o) => toOut(me, o)),
    repairs: data.repairs.map((r) => toRepair(me, r)),
    checks: data.checks.map((c) => toCheck(me, c)),
    buys: data.buys.map((b) => toBuy(me, b)),
    // The shopping list's lines on an order still to place (lib/orders): "on PO-0004", so nobody buys them at the shop too.
    onOrder: Object.fromEntries(data.orders.flatMap((o) => (o.lines ?? []).map((l) => [l.buyId ?? l.itemId ?? "", o.number])).filter(([k]) => k)),
    expected,
    ...(arrivals ? { arrivals } : {}),
  };
}

export async function getItem(id: string): Promise<StoreItem | null> {
  const raw = await getBuyersClient().fetch<RawItem | null>(`*[_id == $id && _type == "storeItem"][0] ${ITEM_FIELDS}`, { ...params, id });
  return raw ? withLevel(raw) : null;
}

/** Everything that ever moved for one item. */
export async function itemHistory(me: TodoMe, id: string): Promise<{ item: StoreItem; history: StoreEntry[] }> {
  if (!isId(ITEM_PREFIX, id)) throw new TodoError(404, "That item isn't in the store any more.");
  const data = await getBuyersClient().fetch<{ item: RawItem | null; moves: RawMove[]; bought: RawMove[]; boughtMore: RawMoreBought[] }>(
    `{
      "item": *[_id == $id && _type == "storeItem"][0] ${ITEM_FIELDS},
      "moves": *[_type == "storeMove" && itemId == $id] | order(at desc)[0...1000] ${MOVE_FIELDS},
      "bought": *[_type == "siteExpense" && string::startsWith(_id, $expensePrefix) && itemId == $id && toStore == true] | order(createdAt desc)[0...1000] ${BOUGHT_FIELDS},
      "boughtMore": *[_type == "siteExpense" && string::startsWith(_id, $expensePrefix) && $id in moreLines[toStore == true].itemId] | order(createdAt desc)[0...1000] ${MORE_BOUGHT_FIELDS}
    }`,
    { ...params, id }
  );
  if (!data.item) throw new TodoError(404, "That item isn't in the store any more.");
  const more = moreBought(data.boughtMore, id);
  return { item: withLevel(data.item), history: history(me, data.moves, [...data.bought, ...more], 1000, 1000 + more.length) };
}

/* ---------- items ---------- */

export const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

function cleanName(value: unknown) {
  const name = cleanText(value, MAX_ITEM_NAME, "name").replace(/\s+/g, " ");
  if (!name) throw new TodoError(400, "Type what it is, e.g. Cement 50kg.");
  return name;
}
function cleanUnit(value: unknown) {
  return cleanText(value, MAX_UNIT, "unit").replace(/\s+/g, " ").toLowerCase() || "pcs";
}
function cleanQty(value: unknown, zeroOk: boolean, message?: string) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || (!zeroOk && n === 0) || n > 1_000_000) {
    throw new TodoError(400, message ?? (zeroOk ? "Type how many are there (0 if none)." : "Type how many."));
  }
  return round(n);
}
function cleanOptionalQty(value: unknown, message: string) {
  return value === null || value === undefined || value === "" ? null : cleanQty(value, true, message);
}
function cleanFloor(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !(FLOORS as readonly string[]).includes(value)) throw new TodoError(400, "Pick a floor from the list.");
  return value;
}

/** An item by its name or a name it had before (so old names still find it). */
export async function findItem(name: string): Promise<{ id: string; stocked: boolean } | null> {
  return getBuyersClient().fetch(
    `*[_type == "storeItem" && string::startsWith(_id, $prefix) && (lower(name) == $key || $key in aliases)][0]{ "id": _id, "stocked": coalesce(stocked, true) }`,
    { prefix: ITEM_PREFIX, key: key(name) }
  );
}

async function createItemDoc(
  me: TodoMe,
  name: string,
  unit: string,
  photoId: string | null = null,
  category: StoreCategory = guessCategory(name),
  trade: Trade = guessItemTrade(name, category),
  review: Record<string, unknown> | null = null
): Promise<string> {
  const id = newId(ITEM_PREFIX);
  await getBuyersClient().create({
    _id: id,
    _type: "storeItem",
    name,
    unit,
    category,
    trade,
    ...(review ? { review } : {}),
    stocked: true,
    ...(photoId ? { photo: photoRef(photoId) } : {}),
    createdAt: new Date().toISOString(),
    createdBy: me.name,
  });
  return id;
}

/**
 * The item a paid Material purchase adds stock to: the one with that name (or an old name of it),
 * else a new one. Buying something again that was set "not kept in the store" puts it back.
 */
export async function itemForPurchase(me: TodoMe, material: string, unit: unknown): Promise<{ id: string; name: string }> {
  const found = await findItem(material);
  if (found) {
    const client = getBuyersClient();
    if (!found.stocked) await client.patch(found.id).set({ stocked: true }).commit();
    const name = await client.fetch<string>(`*[_id == $id][0].name`, { id: found.id });
    return { id: found.id, name: name || material };
  }
  const name = cleanName(material);
  // New in the store from a site login's purchase: on the office's "To check" too.
  return { id: await createItemDoc(me, name, cleanUnit(unit), null, undefined, undefined, me.kind !== "admin" ? { by: me.name, byId: me.id, at: new Date().toISOString() } : null), name };
}

/** A new item, with what is on the shelf now (its starting count) and a photo of it. Anyone who uses the store. */
export async function createItem(me: TodoMe, body: Record<string, unknown>): Promise<StoreItem> {
  const name = cleanName(body.name);
  const unit = cleanUnit(body.unit);
  const count = cleanOptionalQty(body.count, "Type how many are there now (0 if none).");
  const photoId = cleanPhotoRef(body.photoId);
  // The category and trade picked, else what the name suggests.
  const category = isStoreCategory(body.category) ? body.category : guessCategory(name);
  const trade = cleanTrade(body.trade) ?? guessItemTrade(name, category);
  if (await findItem(name)) throw new TodoError(409, `"${name}" is already in the store. Find it in the list and count it there.`);
  // A site login's new item waits for the office's check (the storekeeper's names aren't always right), with what it
  // might be a double of.
  const id = await createItemDoc(me, name, unit, photoId, category, trade, await newReview(me, body.doubles));
  if (count !== null) {
    await getBuyersClient().create({
      _id: newId(MOVE_PREFIX),
      _type: "storeMove",
      itemId: id,
      kind: "count",
      qty: count,
      diff: count,
      opening: true,
      note: "",
      at: new Date().toISOString(),
      by: me.name,
      byId: me.id,
    });
  }
  const item = await getItem(id);
  if (!item) throw new TodoError(502, "It was saved but couldn't be read back. Refresh the page.");
  return item;
}

/** A new photo of an item's stock. Anyone who uses the store. */
export async function setItemPhoto(id: string, value: unknown): Promise<StoreItem> {
  if (!isId(ITEM_PREFIX, id)) throw new TodoError(404, "That item isn't in the store any more.");
  const photoId = cleanPhotoRef(value);
  if (!photoId) throw new TodoError(400, "Take a photo first.");
  const client = getBuyersClient();
  const before = await client.fetch<{ photo?: string } | null>(`*[_id == $id && _type == "storeItem"][0]{ "photo": photo.asset._ref }`, { id });
  if (!before) throw new TodoError(404, "That item isn't in the store any more.");
  await client.patch(id).set({ photo: photoRef(photoId) }).commit();
  if (before.photo && before.photo !== photoId) await dropPhoto(before.photo, "store");
  const item = await getItem(id);
  if (!item) throw new TodoError(404, "That item isn't in the store any more.");
  return item;
}

/** The office: rename, unit, category, reorder point and quantity, dismiss a reorder, or stop keeping it in the store. */
export async function updateItem(id: string, body: Record<string, unknown>): Promise<StoreItem> {
  if (!isId(ITEM_PREFIX, id)) throw new TodoError(404, "That item isn't in the store any more.");
  const client = getBuyersClient();
  const before = await client.fetch<{ name: string; aliases?: string[] } | null>(`*[_id == $id && _type == "storeItem"][0]{ name, aliases }`, { id });
  if (!before) throw new TodoError(404, "That item isn't in the store any more.");
  const set: Record<string, unknown> = {};
  if ("name" in body) {
    const name = cleanName(body.name);
    if (key(name) !== key(before.name)) {
      const clash = await findItem(name);
      if (clash && clash.id !== id) throw new TodoError(409, `There's already "${name}" in the store.`);
      set.name = name;
      // Purchases typed with the old name still land on this item.
      set.aliases = Array.from(new Set([...(before.aliases ?? []), key(before.name)])).filter((a) => a !== key(name));
    }
  }
  if ("unit" in body) set.unit = cleanUnit(body.unit);
  if ("category" in body) {
    if (!isStoreCategory(body.category)) throw new TodoError(400, "Pick one of the categories.");
    set.category = body.category;
  }
  if ("trade" in body) {
    const trade = cleanTrade(body.trade);
    if (!trade) throw new TodoError(400, "Pick who uses it.");
    set.trade = trade;
  }
  if ("low" in body) set.low = cleanOptionalQty(body.low, "Type the reorder point as a number, or leave it empty.");
  if ("reorderQty" in body) set.reorderQty = cleanOptionalQty(body.reorderQty, "Type how much to reorder as a number, or leave it empty.");
  if ("reorderDismissed" in body) {
    set.reorderDismissed = body.reorderDismissed === true;
    set.reorderDismissedAt = body.reorderDismissed === true ? new Date().toISOString() : null;
  }
  if ("stocked" in body) set.stocked = body.stocked !== false;
  // The office looked at it (checked, or changed it): off "To check".
  const patch = client.patch(id).unset(["review"]);
  await (Object.keys(set).length ? patch.set(set) : patch).commit();
  const item = await getItem(id);
  if (!item) throw new TodoError(404, "That item isn't in the store any more.");
  return item;
}

/**
 * The office: an item gone for good, with everything recorded for it (Niko, 3 Nov 2026: "Let me delete things outright
 * but only me as admin, the new storekeeper put this hammer as a material and it's wrong, it's a tool"). Purchases of
 * it stay in the expenses, no longer counted into the store.
 */
export async function deleteItem(id: string): Promise<void> {
  if (!isId(ITEM_PREFIX, id)) throw new TodoError(404, "That item isn't in the store any more.");
  const client = getBuyersClient();
  const found = await client.fetch<{ photo?: string; moves: { _id: string; photo?: string }[]; bought: string[]; boughtMore: string[] } | null>(
    `*[_id == $id && _type == "storeItem"][0]{
      "photo": photo.asset._ref,
      "moves": *[_type == "storeMove" && itemId == ^._id]{ _id, "photo": photo.asset._ref },
      "bought": *[_type == "siteExpense" && itemId == ^._id]._id,
      "boughtMore": *[_type == "siteExpense" && ^._id in moreLines[].itemId]._id
    }`,
    { id }
  );
  if (!found) return;
  const tx = client.transaction();
  for (const move of found.moves) tx.delete(move._id);
  for (const expense of found.bought) tx.patch(expense, (p) => p.set({ toStore: false }).unset(["itemId"]));
  const line = `moreLines[itemId == "${id}"]`;
  for (const expense of found.boughtMore) tx.patch(expense, (p) => p.set({ [`${line}.toStore`]: false }).unset([`${line}.itemId`]));
  tx.delete(id);
  await tx.commit();
  for (const photo of [found.photo, ...found.moves.map((m) => m.photo)]) if (photo) await dropPhoto(photo, "store");
}

/** A trade sent by the phone: one of the list, null when none was sent. */
function cleanTrade(value: unknown): Trade | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isTrade(value)) throw new TodoError(400, "Pick who uses it.");
  return value;
}

/* ---------- moves ---------- */

const KINDS: MoveKind[] = ["out", "back", "in", "count"];

export async function addMove(me: TodoMe, body: Record<string, unknown>): Promise<{ item: StoreItem; entry: StoreEntry }> {
  const kind = body.kind as MoveKind;
  if (!KINDS.includes(kind)) throw new TodoError(400, "Unknown change.");
  if (kind === "in" && me.kind !== "admin") throw new TodoError(403, "Only the office adds stock by hand. Purchases go in with the expense.");
  const itemId = body.itemId;
  if (!isId(ITEM_PREFIX, itemId)) throw new TodoError(404, "That item isn't in the store any more.");
  const qty = cleanQty(body.qty, kind === "count");
  const moving = kind === "out" || kind === "back";
  const floor = moving ? cleanFloor(body.floor) : null;
  const note = cleanText(body.note, MAX_MOVE_NOTE, "note");
  const photoId = cleanPhotoRef(body.photoId);
  // Niko, 23 Oct 2026: "any stock movements require a photo of the stock going out".
  if (kind === "out" && !photoId) throw new TodoError(400, "Take a photo of what's going out first.");
  // Niko, 18 Dec 2026: who took it or brought it back (when it's said) is picked from the workers list, never typed.
  const ask = kind === "out" ? "Pick who took it from the workers list." : "Pick who brought it back from the workers list.";
  const [item, who] = await Promise.all([getItem(itemId), moving ? pickedWorker(body, ask, false) : null]);
  if (!item) throw new TodoError(404, "That item isn't in the store any more.");

  const doc = {
    _id: newId(MOVE_PREFIX),
    _type: "storeMove",
    itemId,
    kind,
    qty,
    ...(kind === "count" ? { diff: round(qty - item.level) } : {}),
    ...(floor ? { floor } : {}),
    ...(who ? { person: who.person, workerId: who.workerId } : {}),
    ...(photoId ? { photo: photoRef(photoId) } : {}),
    note,
    at: new Date().toISOString(),
    by: me.name,
    byId: me.id,
  };
  const created = await getBuyersClient().create(doc);
  const [after, saved] = await Promise.all([
    getItem(itemId),
    getBuyersClient().fetch<RawMove | null>(`*[_id == $id][0] ${MOVE_FIELDS}`, { id: created._id }),
  ]);
  if (!after || !saved) throw new TodoError(404, "That item isn't in the store any more.");
  return { item: after, entry: toEntry(me, saved) };
}

/** Undo a wrong entry: the office any time; a site login its own, for a few minutes. */
export async function deleteMove(me: TodoMe, id: string): Promise<StoreItem | null> {
  if (!isId(MOVE_PREFIX, id)) throw new TodoError(404, "That entry isn't there any more.");
  const client = getBuyersClient();
  const move = await client.fetch<{ byId?: string; at: string; itemId: string; photo?: string } | null>(
    `*[_id == $id && _type == "storeMove"][0]{ byId, at, itemId, "photo": photo.asset._ref }`,
    { id }
  );
  if (!move) return null;
  if (me.kind !== "admin") {
    if (move.byId !== me.id) throw new TodoError(403, "Only the office can remove what someone else recorded.");
    if (Date.now() - Date.parse(move.at) > UNDO_MINUTES * 60_000) {
      throw new TodoError(403, `That was more than ${UNDO_MINUTES} minutes ago. Ask the office to correct it.`);
    }
  }
  await client.delete(id);
  // A check-in (or a count) a payment was tied to: that payment adds its stock itself again.
  await untie(id);
  if (move.photo) await dropPhoto(move.photo, "store");
  return getItem(move.itemId);
}
