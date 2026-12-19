import "server-only";

import { randomBytes } from "node:crypto";

import { notifyOwner } from "@/lib/alerts/notify";
import { getBuyersClient } from "@/lib/sanity/buyersClient";
import { isId, newId, TOOL_OUT_PREFIX, TOOL_PREFIX, TOOL_REPAIR_PREFIX } from "@/lib/site/ids";
import { cleanPhotoRef, cleanText, dropPhoto, photoRef, TodoError } from "@/lib/todo/server";
import type { TodoMe } from "@/lib/todo/shared";
import { guessToolTrade } from "./categories";
import { newReview } from "./doublesCheck";
import { pickedWorker } from "./workers";
import {
  CONDITION_NAMES,
  conditionAfter,
  isCondition,
  isOpenRepair,
  isTrade,
  MAX_MOVE_NOTE,
  MAX_REPAIRER,
  MAX_TOOL_COUNT,
  MAX_TOOL_NAME,
  needsFixing,
  UNDO_MINUTES,
  type Condition,
  type RepairState,
  type StoreTool,
  type ToolOut,
  type ToolRepair,
  type ToolReturn,
  type Trade,
} from "./shared";

// Tools (Niko, 23 Oct 2026: "a section for tools with daily take outs and returns"). Each take-out
// is one record per tool, with who took it; what comes back is written onto that same record, so
// "still out" can never disagree with the returns. Tools taken together share one photo. A tool's
// number is how many we have: the office keeps it right, and marking one lost takes it off.

/** An item's or a tool's "To check" (only the office gets it). */
export const REVIEW_FIELDS = `review{ by, at, what, said, "doubles": doubles[]{ kind, id, why, "sure": coalesce(sure, false) }, counted{ by, at, count, was }, "looked": defined(looked) }`;

export const TOOL_FIELDS = `{
  "id": _id,
  "name": coalesce(name, ""),
  "count": coalesce(count, 0),
  "retired": coalesce(retired, false),
  "photoUrl": photo.asset->url,
  "trade": trade,
  "condition": condition,
  "review": ${REVIEW_FIELDS}
}`;
export const OUT_FIELDS = `{
  "id": _id, toolId, qty, "person": coalesce(person, ""), "workerId": workerId, "note": coalesce(note, ""), "photoUrl": photo.asset->url,
  at, "by": coalesce(by, ""), byId, "closedAt": closedAt,
  "returns": coalesce(returns[]{
    "key": _key, qty, "lost": coalesce(lost, false), "condition": condition, "note": coalesce(note, ""), "photoUrl": photo.asset->url, at, "by": coalesce(by, ""), byId
  }, [])
}`;

export const REPAIR_FIELDS = `{
  "id": _id, toolId, qty, condition, "note": coalesce(note, ""), "photoUrl": photo.asset->url, "person": person,
  at, "by": coalesce(by, ""), byId, "state": coalesce(state, "waiting"),
  "sentAt": sentAt, "sentTo": coalesce(sentTo, ""), "sentBy": sentBy, "closedAt": closedAt, "closedBy": closedBy
}`;
export type RawRepair = Omit<ToolRepair, "mine"> & { byId?: string };
export const toRepair = (me: TodoMe, { byId, ...r }: RawRepair): ToolRepair => ({ ...r, mine: !!byId && byId === me.id });

type RawReturn = Omit<ToolReturn, "mine"> & { byId?: string };
export type RawOut = Omit<ToolOut, "mine" | "returns"> & { byId?: string; returns: RawReturn[] };

/** Marks what whoever is looking recorded themselves (they can undo it for a few minutes). */
export function toOut(me: TodoMe, { byId, returns, ...out }: RawOut): ToolOut {
  return {
    ...out,
    mine: !!byId && byId === me.id,
    returns: returns.map(({ byId: returnBy, ...r }) => ({ ...r, mine: !!returnBy && returnBy === me.id })),
  };
}

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const GONE = "That tool isn't on the list any more.";
const OUT_GONE = "That take-out isn't on the record any more. Refresh the page.";
const REPAIR_GONE = "That isn't on the repair list any more. Refresh the page.";

function cleanToolName(value: unknown) {
  const name = cleanText(value, MAX_TOOL_NAME, "name").replace(/\s+/g, " ");
  if (!name) throw new TodoError(400, "Type what the tool is, e.g. Angle grinder.");
  return name;
}
function cleanWhole(value: unknown, min: number, message: string) {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > MAX_TOOL_COUNT) throw new TodoError(400, message);
  return n;
}
function cleanTrade(value: unknown): Trade | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isTrade(value)) throw new TodoError(400, "Pick who uses it.");
  return value;
}
function cleanCondition(value: unknown): Condition | null {
  if (value === null || value === undefined || value === "") return null;
  if (!isCondition(value)) throw new TodoError(400, "Pick the state it's in.");
  return value;
}
/** Two people saving the same take-out at the same moment: the second looks again. */
const isClash = (error: unknown) => (error as { statusCode?: number })?.statusCode === 409;

export async function findTool(name: string): Promise<string | null> {
  return getBuyersClient().fetch(`*[_type == "storeTool" && string::startsWith(_id, $prefix) && lower(name) == $key][0]._id`, {
    prefix: TOOL_PREFIX,
    key: key(name),
  });
}

export async function getTool(id: string): Promise<StoreTool | null> {
  return getBuyersClient().fetch<StoreTool | null>(`*[_id == $id && _type == "storeTool"][0] ${TOOL_FIELDS}`, { id });
}

/** How many of a tool are out now (taken, not back yet). */
export async function outNow(id: string): Promise<number> {
  return getBuyersClient().fetch<number>(
    `coalesce(math::sum(*[_type == "toolOut" && toolId == $id && !defined(closedAt)].qty), 0) - coalesce(math::sum(*[_type == "toolOut" && toolId == $id && !defined(closedAt)].returns[].qty), 0)`,
    { id }
  );
}

async function readOuts(me: TodoMe, ids: string[]): Promise<ToolOut[]> {
  const raw = await getBuyersClient().fetch<RawOut[]>(`*[_type == "toolOut" && _id in $ids] | order(at desc) ${OUT_FIELDS}`, { ids });
  return raw.map((o) => toOut(me, o));
}

/* ---------- the list of tools ---------- */

/** A tool for the list, with how many we have and a photo. Anyone who uses the store. */
export async function createTool(me: TodoMe, body: Record<string, unknown>): Promise<StoreTool> {
  const name = cleanToolName(body.name);
  const count = cleanWhole(body.count, 0, "Type how many we have (0 if none).");
  const photoId = cleanPhotoRef(body.photoId);
  const trade = cleanTrade(body.trade) ?? guessToolTrade(name);
  const condition = cleanCondition(body.condition);
  if (await findTool(name)) throw new TodoError(409, `"${name}" is already on the tool list.`);
  // A site login's new tool waits for the office's check, with what it might be a double of.
  const review = await newReview(me, body.doubles);
  const id = newId(TOOL_PREFIX);
  await getBuyersClient().create({
    _id: id,
    _type: "storeTool",
    name,
    count,
    trade,
    ...(condition ? { condition } : {}),
    ...(review ? { review } : {}),
    ...(photoId ? { photo: photoRef(photoId) } : {}),
    createdAt: new Date().toISOString(),
    createdBy: me.name,
  });
  if (condition && needsFixing(condition) && count > 0) await newRepair(me, { toolId: id, qty: count, condition, note: "", photoId: null, person: null });
  const tool = await getTool(id);
  if (!tool) throw new TodoError(502, "It was saved but couldn't be read back. Refresh the page.");
  return tool;
}

/** A new photo of a tool. Anyone who uses the store. */
export async function setToolPhoto(id: string, value: unknown): Promise<StoreTool> {
  if (!isId(TOOL_PREFIX, id)) throw new TodoError(404, GONE);
  const photoId = cleanPhotoRef(value);
  if (!photoId) throw new TodoError(400, "Take a photo first.");
  const client = getBuyersClient();
  const before = await client.fetch<{ photo?: string } | null>(`*[_id == $id && _type == "storeTool"][0]{ "photo": photo.asset._ref }`, { id });
  if (!before) throw new TodoError(404, GONE);
  await client.patch(id).set({ photo: photoRef(photoId) }).commit();
  if (before.photo && before.photo !== photoId) await dropPhoto(before.photo, "store");
  const tool = await getTool(id);
  if (!tool) throw new TodoError(404, GONE);
  return tool;
}

/** The state a tool is in, set on the tool (repaired, or found broken). Anyone who uses the store. */
export async function setToolCondition(me: TodoMe, id: string, value: unknown): Promise<StoreTool> {
  if (!isId(TOOL_PREFIX, id)) throw new TodoError(404, GONE);
  const condition = cleanCondition(value);
  if (!condition) throw new TodoError(400, "Pick the state it's in.");
  const before = await getTool(id);
  if (!before) throw new TodoError(404, GONE);
  await getBuyersClient().patch(id).set({ condition }).commit();
  await repairsFollow(me, before, condition);
  return { ...before, condition };
}

/**
 * The state said on the tool, and its repair list: "Needs repair" or "Broken" puts one of it on the list (unless some
 * of it is already); "Good" or "New" means what was on it is fixed.
 */
async function repairsFollow(me: TodoMe, tool: StoreTool, condition: Condition): Promise<void> {
  const client = getBuyersClient();
  const open = await client.fetch<string[]>(`*[_type == "toolRepair" && toolId == $id && state in ["waiting", "away"]]._id`, { id: tool.id });
  if (needsFixing(condition) && open.length === 0 && tool.count > 0) {
    await newRepair(me, { toolId: tool.id, qty: 1, condition, note: "", photoId: null, person: null });
  } else if ((condition === "good" || condition === "new") && open.length) {
    const at = new Date().toISOString();
    const tx = client.transaction();
    for (const id of open) tx.patch(id, (p) => p.set({ state: "fixed", closedAt: at, closedBy: me.name }));
    await tx.commit();
  }
}

/** The office: rename, how many we have, who uses it, the state it's in, or "not used any more". */
export async function updateTool(me: TodoMe, id: string, body: Record<string, unknown>): Promise<StoreTool> {
  if (!isId(TOOL_PREFIX, id)) throw new TodoError(404, GONE);
  const before = await getTool(id);
  if (!before) throw new TodoError(404, GONE);
  const set: Record<string, unknown> = {};
  if ("name" in body) {
    const name = cleanToolName(body.name);
    if (key(name) !== key(before.name)) {
      const clash = await findTool(name);
      if (clash && clash !== id) throw new TodoError(409, `There's already "${name}" on the tool list.`);
      set.name = name;
    }
  }
  if ("count" in body) {
    const count = cleanWhole(body.count, 0, "Type how many we have (0 if none).");
    const out = await outNow(id);
    if (count < out) {
      throw new TodoError(409, `${out} ${out === 1 ? "is" : "are"} out now, so we have at least ${out}. Record what came back (or mark it lost) first.`);
    }
    set.count = count;
  }
  if ("retired" in body) set.retired = body.retired === true;
  if ("trade" in body) {
    const trade = cleanTrade(body.trade);
    if (!trade) throw new TodoError(400, "Pick who uses it.");
    set.trade = trade;
  }
  if ("condition" in body) {
    const condition = cleanCondition(body.condition);
    if (condition) set.condition = condition;
  }
  // The office looked at it (checked, or changed it): off "To check".
  const patch = getBuyersClient().patch(id).unset(["review"]);
  await (Object.keys(set).length ? patch.set(set) : patch).commit();
  if (typeof set.condition === "string" && set.condition !== before.condition) await repairsFollow(me, before, set.condition as Condition);
  const tool = await getTool(id);
  if (!tool) throw new TodoError(404, GONE);
  return tool;
}

/** Everything that ever went out for one tool, newest first, and every time it needed fixing. */
export async function toolHistory(me: TodoMe, id: string): Promise<{ tool: StoreTool; outs: ToolOut[]; repairs: ToolRepair[] }> {
  if (!isId(TOOL_PREFIX, id)) throw new TodoError(404, GONE);
  const data = await getBuyersClient().fetch<{ tool: StoreTool | null; outs: RawOut[]; repairs: RawRepair[] }>(
    `{
      "tool": *[_id == $id && _type == "storeTool"][0] ${TOOL_FIELDS},
      "outs": *[_type == "toolOut" && toolId == $id] | order(at desc)[0...500] ${OUT_FIELDS},
      "repairs": *[_type == "toolRepair" && toolId == $id] | order(at desc)[0...200] ${REPAIR_FIELDS}
    }`,
    { id }
  );
  if (!data.tool) throw new TodoError(404, GONE);
  return { tool: data.tool, outs: data.outs.map((o) => toOut(me, o)), repairs: data.repairs.map((r) => toRepair(me, r)) };
}

/* ---------- tools to fix ---------- */

type RepairInput = { toolId: string; qty: number; condition: Condition; note: string; photoId: string | null; person: string | null; outId?: string; returnKey?: string };

async function newRepair(me: TodoMe, r: RepairInput): Promise<string> {
  const id = newId(TOOL_REPAIR_PREFIX);
  await getBuyersClient().create(repairDoc(me, id, r, new Date().toISOString()));
  return id;
}
function repairDoc(me: TodoMe, _id: string, r: RepairInput, at: string) {
  return {
    _id,
    _type: "toolRepair",
    toolId: r.toolId,
    qty: r.qty,
    condition: r.condition,
    note: r.note,
    ...(r.photoId ? { photo: photoRef(r.photoId) } : {}),
    person: r.person || null,
    ...(r.outId ? { outId: r.outId, returnKey: r.returnKey } : {}),
    state: "waiting",
    at,
    by: me.name,
    byId: me.id,
  };
}

async function readRepair(me: TodoMe, id: string): Promise<ToolRepair | null> {
  const raw = await getBuyersClient().fetch<RawRepair | null>(`*[_id == $id && _type == "toolRepair"][0] ${REPAIR_FIELDS}`, { id });
  return raw ? toRepair(me, raw) : null;
}

/** These tools' repairs: the open ones, and those closed in the last month (as the store page has them). */
export async function repairsFor(me: TodoMe, toolIds: string[]): Promise<ToolRepair[]> {
  if (!toolIds.length) return [];
  const raw = await getBuyersClient().fetch<RawRepair[]>(
    `*[_type == "toolRepair" && toolId in $ids && (state in ["waiting", "away"] || closedAt >= $since)] | order(at desc) ${REPAIR_FIELDS}`,
    { ids: toolIds, since: new Date(Date.now() - 31 * 86_400_000).toISOString() }
  );
  return raw.map((r) => toRepair(me, r));
}

/** Nothing of a tool left on the repair list: a "Needs repair" or "Broken" said on the tool itself is over (it's Good). */
async function settleCondition(toolId: string): Promise<void> {
  const client = getBuyersClient();
  const t = await client.fetch<{ condition: Condition | null; open: number } | null>(
    `*[_id == $id && _type == "storeTool"][0]{ condition, "open": count(*[_type == "toolRepair" && toolId == ^._id && state in ["waiting", "away"]]) }`,
    { id: toolId }
  );
  if (t && t.open === 0 && needsFixing(t.condition)) await client.patch(toolId).set({ condition: "good" }).commit();
}

/**
 * Some of a tool found broken or needing repair (in the store, say): how many, what's wrong, a photo if there is one.
 * Anyone who uses the store; a site login's reaches the office.
 */
export async function reportRepair(me: TodoMe, body: Record<string, unknown>): Promise<{ repair: ToolRepair; tool: StoreTool }> {
  const toolId = body.toolId;
  if (!isId(TOOL_PREFIX, toolId)) throw new TodoError(404, GONE);
  const condition = cleanCondition(body.condition);
  if (!condition || !needsFixing(condition)) throw new TodoError(400, "Pick Needs repair or Broken.");
  const tool = await getTool(toolId);
  if (!tool || tool.retired) throw new TodoError(404, GONE);
  const client = getBuyersClient();
  const open = await client.fetch<number>(`coalesce(math::sum(*[_type == "toolRepair" && toolId == $id && state in ["waiting", "away"]].qty), 0)`, { id: toolId });
  const left = tool.count - open;
  if (left <= 0) throw new TodoError(409, tool.count === 1 ? "It's on the repair list already." : `All ${tool.count} are on the repair list already.`);
  const qty = cleanWhole(body.qty ?? 1, 1, "Say how many need fixing.");
  if (qty > left) throw new TodoError(409, `Only ${left} more can go on the repair list: ${open} ${open === 1 ? "is" : "are"} on it already.`);
  const note = cleanText(body.note, MAX_MOVE_NOTE, "note");
  const photoId = cleanPhotoRef(body.photoId);
  const id = newId(TOOL_REPAIR_PREFIX);
  await client
    .transaction()
    .create(repairDoc(me, id, { toolId, qty, condition, note, photoId, person: null }, new Date().toISOString()))
    .patch(toolId, (p) => p.set({ condition: conditionAfter(tool.condition, condition) }))
    .commit();
  if (me.kind !== "admin") {
    await notifyOwner({
      kind: "store",
      title: `${qty > 1 ? `${qty} x ` : ""}${tool.name}: ${condition === "broken" ? "broken" : "needs repair"}`,
      lines: [`Reported by ${me.name}`, ...(note ? [`Note: ${note}`] : [])],
      links: [{ label: "Open the store room", url: "/todo/store" }],
    });
  }
  const [repair, saved] = await Promise.all([readRepair(me, id), getTool(toolId)]);
  return { repair: repair!, tool: saved! };
}

/**
 * A repair moved on: { action: "sent", to? } (out to be fixed), "unsend" (it didn't go after all), "fixed" (back and
 * working), or "scrap" (the office: it can't be fixed, it comes off how many we have).
 */
export async function changeRepair(me: TodoMe, id: string, body: Record<string, unknown>): Promise<{ repair: ToolRepair | null; tool: StoreTool | null }> {
  if (!isId(TOOL_REPAIR_PREFIX, id)) throw new TodoError(404, REPAIR_GONE);
  const client = getBuyersClient();
  const r = await client.fetch<{ toolId: string; qty: number; state: RepairState } | null>(`*[_id == $id && _type == "toolRepair"][0]{ toolId, qty, "state": coalesce(state, "waiting") }`, { id });
  if (!r) throw new TodoError(404, REPAIR_GONE);
  const at = new Date().toISOString();
  const closed = "It's off the repair list already.";
  if (body.action === "sent") {
    if (r.state !== "waiting") throw new TodoError(409, r.state === "away" ? "It's at the repairer already." : closed);
    await client.patch(id).set({ state: "away", sentAt: at, sentTo: cleanText(body.to, MAX_REPAIRER, "repairer"), sentBy: me.name }).commit();
  } else if (body.action === "unsend") {
    if (r.state !== "away") throw new TodoError(409, "It isn't at the repairer.");
    await client.patch(id).set({ state: "waiting" }).unset(["sentAt", "sentTo", "sentBy"]).commit();
  } else if (body.action === "fixed") {
    if (!isOpenRepair(r)) throw new TodoError(409, closed);
    await client.patch(id).set({ state: "fixed", closedAt: at, closedBy: me.name }).commit();
    await settleCondition(r.toolId);
  } else if (body.action === "scrap") {
    if (me.kind !== "admin") throw new TodoError(403, "Only the office can write a tool off.");
    if (!isOpenRepair(r)) throw new TodoError(409, closed);
    const tool = await getTool(r.toolId);
    const out = await outNow(r.toolId);
    const count = Math.max(0, (tool?.count ?? 0) - r.qty);
    if (count < out) throw new TodoError(409, `${out} ${out === 1 ? "is" : "are"} out now: record what came back first.`);
    await client
      .transaction()
      .patch(id, (p) => p.set({ state: "scrapped", closedAt: at, closedBy: me.name }))
      .patch(r.toolId, (p) => p.set({ count }))
      .commit();
    await settleCondition(r.toolId);
  } else throw new TodoError(400, "That button isn't known.");
  const [repair, tool] = await Promise.all([readRepair(me, id), getTool(r.toolId)]);
  return { repair, tool };
}

/** A repair reported by mistake taken off (the office, or whoever reported it, for a few minutes). One written off stays. */
export async function deleteRepair(me: TodoMe, id: string): Promise<StoreTool | null> {
  if (!isId(TOOL_REPAIR_PREFIX, id)) throw new TodoError(404, REPAIR_GONE);
  const client = getBuyersClient();
  const r = await client.fetch<{ toolId: string; byId?: string; at: string; state: RepairState; photo?: string } | null>(
    `*[_id == $id && _type == "toolRepair"][0]{ toolId, byId, at, "state": coalesce(state, "waiting"), "photo": photo.asset._ref }`,
    { id }
  );
  if (!r) return null;
  mayUndo(me, r.byId, r.at);
  if (r.state === "scrapped") throw new TodoError(409, "A tool written off stays on record.");
  await client.delete(id);
  // The photo a return shares with its take-out stays while that uses it.
  if (r.photo) await dropPhoto(r.photo, "store");
  await settleCondition(r.toolId);
  return getTool(r.toolId);
}

/* ---------- out and back ---------- */

/** Tools going out with one person: one record per tool, all with the same photo. */
export async function takeOutTools(me: TodoMe, body: Record<string, unknown>): Promise<ToolOut[]> {
  // Niko, 18 Dec 2026: "Names need to match store room and employees": who takes them is picked from the workers list.
  const ask = "Pick who is taking them from the workers list.";
  if (!body.workerId && !(typeof body.person === "string" && body.person.trim())) throw new TodoError(400, ask);
  const note = cleanText(body.note, MAX_MOVE_NOTE, "note");
  const photoId = cleanPhotoRef(body.photoId);
  // Niko, 23 Oct 2026: anything going out of the store goes with a photo of it.
  if (!photoId) throw new TodoError(400, "Take a photo of the tools going out first.");
  const wanted = new Map<string, number>();
  for (const line of Array.isArray(body.lines) ? body.lines : []) {
    const { toolId, qty } = (line ?? {}) as { toolId?: unknown; qty?: unknown };
    if (!isId(TOOL_PREFIX, toolId)) throw new TodoError(404, GONE);
    wanted.set(toolId, (wanted.get(toolId) ?? 0) + cleanWhole(qty, 1, "Say how many of each tool."));
  }
  if (wanted.size === 0) throw new TodoError(400, "Pick the tools going out.");
  if (wanted.size > 40) throw new TodoError(400, "That's a lot at once: save it in two goes.");
  const client = getBuyersClient();
  const ids = [...wanted.keys()];
  const [found, who] = await Promise.all([client.fetch<string[]>(`*[_type == "storeTool" && _id in $ids]._id`, { ids }), pickedWorker(body, ask, true)]);
  if (found.length !== ids.length) throw new TodoError(404, GONE);
  if (!who) throw new TodoError(400, ask);

  const at = new Date().toISOString();
  const tx = client.transaction();
  const made: string[] = [];
  for (const [toolId, qty] of wanted) {
    const _id = newId(TOOL_OUT_PREFIX);
    made.push(_id);
    tx.create({ _id, _type: "toolOut", toolId, qty, person: who.person, workerId: who.workerId, note, photo: photoRef(photoId), returns: [], at, by: me.name, byId: me.id });
  }
  await tx.commit();
  return readOuts(me, made);
}

/**
 * Closes (some of) one or more take-outs: what came back, or (the office) what never will. "rest"
 * means all that is still out. A tool marked lost comes off how many we have.
 */
async function closeOuts(
  me: TodoMe,
  wanted: Map<string, number | "rest">,
  extra: { note: string; photoId: string | null; lost: boolean; conditions?: Map<string, Condition> }
): Promise<ToolOut[]> {
  const client = getBuyersClient();
  const ids = [...wanted.keys()];
  let came: Came[] = [];
  for (let attempt = 0; ; attempt++) {
    const docs = await client.fetch<{ _id: string; _rev: string; toolId: string; person: string; qty: number; returns: { qty: number }[] | null }[]>(
      `*[_type == "toolOut" && _id in $ids]{ _id, _rev, toolId, "person": coalesce(person, ""), qty, "returns": returns[]{ qty } }`,
      { ids }
    );
    came = [];
    if (docs.length !== ids.length) throw new TodoError(404, OUT_GONE);
    const at = new Date().toISOString();
    const tx = client.transaction();
    const lost = new Map<string, number>();
    for (const doc of docs) {
      const left = doc.qty - (doc.returns ?? []).reduce((n, r) => n + (r.qty || 0), 0);
      if (left <= 0) throw new TodoError(409, "That's already all back. Refresh the page.");
      const asked = wanted.get(doc._id)!;
      const qty = asked === "rest" ? left : asked;
      if (qty > left) throw new TodoError(409, `Only ${left} of that ${left === 1 ? "is" : "are"} still out.`);
      const condition = extra.conditions?.get(doc._id) ?? null;
      const returnKey = randomBytes(6).toString("hex");
      if (condition) came.push({ toolId: doc.toolId, person: doc.person, condition, qty, outId: doc._id, key: returnKey });
      const entry = {
        _key: returnKey,
        qty,
        ...(extra.lost ? { lost: true } : {}),
        ...(condition ? { condition } : {}),
        note: extra.note,
        ...(extra.photoId ? { photo: photoRef(extra.photoId) } : {}),
        at,
        by: me.name,
        byId: me.id,
      };
      tx.patch(doc._id, (p) => {
        const patch = p.ifRevisionId(doc._rev).setIfMissing({ returns: [] }).append("returns", [entry]);
        return qty === left ? patch.set({ closedAt: at }) : patch;
      });
      if (extra.lost) lost.set(doc.toolId, (lost.get(doc.toolId) ?? 0) + qty);
    }
    for (const [toolId, qty] of lost) tx.patch(toolId, (p) => p.setIfMissing({ count: 0 }).dec({ count: qty }));
    try {
      await tx.commit();
      break;
    } catch (error) {
      if (attempt < 3 && isClash(error)) continue;
      throw error;
    }
  }
  if (came.length) await afterReturn(me, came, extra.note, extra.photoId);
  return readOuts(me, ids);
}

type Came = { toolId: string; person: string; condition: Condition; qty: number; outId: string; key: string };

/**
 * Tools came back in a state: onto each tool (only ever worse); a broken or needing-repair one goes on the repair list
 * (how many, the note and the photo it came back with) and tells the office.
 */
async function afterReturn(me: TodoMe, came: Came[], note: string, photoId: string | null): Promise<void> {
  const client = getBuyersClient();
  const tools = await client.fetch<{ _id: string; name: string; condition: Condition | null }[]>(`*[_type == "storeTool" && _id in $ids]{ _id, "name": coalesce(name, ""), condition }`, {
    ids: [...new Set(came.map((c) => c.toolId))],
  });
  const tx = client.transaction();
  let changed = false;
  for (const tool of tools) {
    let now = tool.condition;
    for (const c of came.filter((x) => x.toolId === tool._id)) now = conditionAfter(now, c.condition);
    if (now && now !== tool.condition) {
      tx.patch(tool._id, (p) => p.set({ condition: now }));
      changed = true;
    }
  }
  if (changed) await tx.commit();
  const bad = came.filter((c) => needsFixing(c.condition));
  if (bad.length) {
    const at = new Date().toISOString();
    const repairs = client.transaction();
    for (const c of bad) {
      repairs.create(repairDoc(me, newId(TOOL_REPAIR_PREFIX), { toolId: c.toolId, qty: c.qty, condition: c.condition, note, photoId, person: c.person, outId: c.outId, returnKey: c.key }, at));
    }
    await repairs.commit();
  }
  // Niko records his own; the storekeeper's breakages reach him.
  if (me.kind === "admin" || bad.length === 0) return;
  const name = (id: string) => tools.find((t) => t._id === id)?.name ?? "A tool";
  const words = (c: Condition) => (c === "broken" ? "broken" : "needing repair");
  await notifyOwner({
    kind: "store",
    title: bad.length === 1 ? `${name(bad[0].toolId)} came back ${words(bad[0].condition)}` : `${bad.length} tools came back broken or needing repair`,
    lines: [
      ...bad.map((c) => `${name(c.toolId)}: ${CONDITION_NAMES[c.condition].toLowerCase()}${c.person ? `, from ${c.person}` : ""}`),
      `Recorded by ${me.name}`,
      ...(note ? [`Note: ${note}`] : []),
    ],
    links: [{ label: "Open the store room", url: "/todo/store" }],
  });
}

/**
 * What came back, from one or more take-outs, with its photo (needed since 2 Nov 2026, like a take-out's) and an
 * optional note. Anyone using the store.
 */
export async function returnTools(me: TodoMe, body: Record<string, unknown>): Promise<{ outs: ToolOut[]; tools: StoreTool[]; repairs: ToolRepair[] }> {
  const note = cleanText(body.note, MAX_MOVE_NOTE, "note");
  const photoId = cleanPhotoRef(body.photoId);
  const wanted = new Map<string, number | "rest">();
  // The state each came back in (3 Nov 2026: "Add tool condition buttons").
  const conditions = new Map<string, Condition>();
  for (const line of Array.isArray(body.returns) ? body.returns : []) {
    const { outId, qty, condition } = (line ?? {}) as { outId?: unknown; qty?: unknown; condition?: unknown };
    if (!isId(TOOL_OUT_PREFIX, outId)) throw new TodoError(404, OUT_GONE);
    wanted.set(outId, cleanWhole(qty, 1, "Say how many came back."));
    const c = cleanCondition(condition);
    if (c) conditions.set(outId, c);
  }
  if (wanted.size === 0) throw new TodoError(400, "Tick what came back.");
  if (wanted.size > 40) throw new TodoError(400, "That's a lot at once: save it in two goes.");
  if (!photoId) throw new TodoError(400, "Take a photo of the tools coming back first.");
  const outs = await closeOuts(me, wanted, { note, photoId, lost: false, conditions });
  // The tools as they are now (their state may have changed), and their repair list (a broken one is on it).
  const toolIds = [...new Set(outs.map((o) => o.toolId))];
  const [tools, repairs] = await Promise.all([getBuyersClient().fetch<StoreTool[]>(`*[_type == "storeTool" && _id in $ids] ${TOOL_FIELDS}`, { ids: toolIds }), repairsFor(me, toolIds)]);
  return { outs, tools, repairs };
}

/** The office: what's still out of a take-out is never coming back. */
export async function markLost(me: TodoMe, outId: unknown, note: unknown): Promise<ToolOut[]> {
  if (!isId(TOOL_OUT_PREFIX, outId)) throw new TodoError(404, OUT_GONE);
  return closeOuts(me, new Map([[outId, "rest"]]), { note: cleanText(note, MAX_MOVE_NOTE, "note"), photoId: null, lost: true });
}

/**
 * The office: a tool gone for good, with every take-out it had (Niko, 3 Nov 2026: "Let me delete things outright but only
 * me as admin"). For one that's simply not used any more, "Not used any more" keeps its record.
 */
export async function deleteTool(id: string): Promise<void> {
  if (!isId(TOOL_PREFIX, id)) throw new TodoError(404, GONE);
  const client = getBuyersClient();
  const found = await client.fetch<{
    photo?: string;
    outs: { _id: string; photo?: string; returns: (string | null)[] | null }[];
    repairs: { _id: string; photo?: string }[];
  } | null>(
    `*[_id == $id && _type == "storeTool"][0]{
      "photo": photo.asset._ref,
      "outs": *[_type == "toolOut" && toolId == ^._id]{ _id, "photo": photo.asset._ref, "returns": returns[].photo.asset._ref },
      "repairs": *[_type == "toolRepair" && toolId == ^._id]{ _id, "photo": photo.asset._ref }
    }`,
    { id }
  );
  if (!found) return;
  const tx = client.transaction();
  for (const out of found.outs) tx.delete(out._id);
  for (const r of found.repairs) tx.delete(r._id);
  tx.delete(id);
  await tx.commit();
  // Tools taken out together share a photo: dropPhoto keeps one something still uses.
  const photos = new Set([found.photo, ...found.outs.flatMap((o) => [o.photo, ...(o.returns ?? [])]), ...found.repairs.map((r) => r.photo)].filter((p): p is string => !!p));
  for (const photo of photos) await dropPhoto(photo, "store");
}

function mayUndo(me: TodoMe, byId: string | undefined, at: string) {
  if (me.kind === "admin") return;
  if (byId !== me.id) throw new TodoError(403, "Only the office can remove what someone else recorded.");
  if (Date.now() - Date.parse(at) > UNDO_MINUTES * 60_000) {
    throw new TodoError(403, `That was more than ${UNDO_MINUTES} minutes ago. Ask the office to correct it.`);
  }
}

/** Undo a take-out recorded by mistake (only while none of it has come back). */
export async function deleteToolOut(me: TodoMe, id: string): Promise<void> {
  if (!isId(TOOL_OUT_PREFIX, id)) throw new TodoError(404, OUT_GONE);
  const client = getBuyersClient();
  const doc = await client.fetch<{ byId?: string; at: string; photo?: string; returns: number } | null>(
    `*[_id == $id && _type == "toolOut"][0]{ byId, at, "photo": photo.asset._ref, "returns": count(returns) }`,
    { id }
  );
  if (!doc) return;
  mayUndo(me, doc.byId, doc.at);
  if (doc.returns > 0) throw new TodoError(409, "Some of it has come back already: undo that first.");
  await client.delete(id);
  // Tools taken together share the photo: it only goes once nothing uses it.
  if (doc.photo) await dropPhoto(doc.photo, "store");
}

/** Undo a return (or, the office, a "lost") recorded by mistake: it's out again. */
export async function deleteToolReturn(me: TodoMe, outId: string, returnKey: string): Promise<ToolOut | null> {
  if (!isId(TOOL_OUT_PREFIX, outId) || !/^[a-f0-9]{12}$/.test(returnKey)) throw new TodoError(404, OUT_GONE);
  const client = getBuyersClient();
  let photo: string | undefined;
  for (let attempt = 0; ; attempt++) {
    const doc = await client.fetch<{
      _rev: string;
      toolId: string;
      returns: { _key: string; qty: number; lost?: boolean; byId?: string; at: string; photo?: string }[] | null;
    } | null>(`*[_id == $id && _type == "toolOut"][0]{ _rev, toolId, "returns": returns[]{ _key, qty, lost, byId, at, "photo": photo.asset._ref } }`, {
      id: outId,
    });
    if (!doc) return null;
    const entry = doc.returns?.find((r) => r._key === returnKey);
    if (!entry) break;
    if (entry.lost && me.kind !== "admin") throw new TodoError(403, "Only the office can change that.");
    mayUndo(me, entry.byId, entry.at);
    const tx = client.transaction().patch(outId, (p) => p.ifRevisionId(doc._rev).unset([`returns[_key=="${returnKey}"]`, "closedAt"]));
    if (entry.lost) tx.patch(doc.toolId, (p) => p.setIfMissing({ count: 0 }).inc({ count: entry.qty }));
    try {
      await tx.commit();
      photo = entry.photo;
      break;
    } catch (error) {
      if (attempt < 3 && isClash(error)) continue;
      throw error;
    }
  }
  // What that return put on the repair list (if it hasn't gone to the repairer) comes off with it.
  const made = await client.fetch<{ _id: string; toolId: string }[]>(`*[_type == "toolRepair" && outId == $outId && returnKey == $key && state == "waiting"]{ _id, toolId }`, { outId, key: returnKey });
  if (made.length) {
    const tx = client.transaction();
    for (const r of made) tx.delete(r._id);
    await tx.commit();
    await settleCondition(made[0].toolId);
  }
  if (photo) await dropPhoto(photo, "store");
  return (await readOuts(me, [outId]))[0] ?? null;
}
