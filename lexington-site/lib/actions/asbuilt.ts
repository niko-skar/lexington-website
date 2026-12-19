"use server";

import { randomBytes } from "node:crypto";

import { linePos } from "@/lib/asbuilt/geometry";
import { EDGES_PATH, getAt, getItem, parsePath, pathOf, sameValue, type ParsedPath } from "@/lib/asbuilt/paths";
import { edgesProblem } from "@/lib/asbuilt/split";
import { floorId, isFloorKey, readFloorForPage, readFloorFull, readFloors, SEED_FLOORS } from "@/lib/asbuilt/store";
import type { Change, EdgeFigure, Floor, LogEntry, OpeningEl, OpeningKind, SlabEdge } from "@/lib/asbuilt/types";
import { getAdminSession } from "@/lib/auth/session";
import { getBuyersClient } from "@/lib/sanity/buyersClient";

export type AsBuiltResult = { ok: true; floor: Floor } | { ok: false; error: string };

export interface AsBuiltInput {
  floor: string;
  changes: Change[];
  /** What happened, in words, for the history ("C1 at D/3 measured"). */
  text: string;
  /** The element it was about, for that element's own history. */
  el?: string;
  /** Set when undoing: the history entry being undone. */
  undoOf?: string;
}

const MAX_CHANGES = 80;
// The full log stays in the document; past this the oldest entries go, so the
// document can never grow without end (thousands of edits a floor is plenty).
const MAX_LOG = 5000;
const KINDS: OpeningKind[] = ["void", "duct", "stair", "pool"];
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const ADDED_KEY_RE = /^v[a-z0-9]{6,16}$/;
const KEY_RE = /^[A-Za-z0-9_-]{1,40}$/;

class Refused extends Error {}

const fail = (error: string): AsBuiltResult => ({ ok: false, error });
const newKey = () => randomBytes(6).toString("hex");

function num(v: unknown, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > max)
    throw new Refused("That number doesn't look right.");
  return Math.round(v * 10) / 10;
}

function text(v: unknown, max: number): string {
  if (typeof v !== "string") throw new Refused("That text doesn't look right.");
  return v.trim().slice(0, max);
}

function faces(v: unknown, withWall: boolean) {
  if (!v || typeof v !== "object") throw new Refused("Those measurements don't look right.");
  const o = v as Record<string, unknown>;
  const out = { l: num(o.l, 60000), r: num(o.r, 60000), t: num(o.t, 60000), b: num(o.b, 60000) };
  if (out.r - out.l < 20 || out.b - out.t < 20)
    throw new Refused("A face is on the wrong side: check left/right and above/below.");
  if (out.r - out.l > 30000 || out.b - out.t > 30000) throw new Refused("That size is too big. Check the numbers.");
  if (!withWall) return out;
  const wall = num(o.wall, 2000);
  if (wall < 50 || wall * 2 >= Math.min(out.r - out.l, out.b - out.t))
    throw new Refused("The wall thickness doesn't fit the core.");
  return { ...out, wall };
}

function isoDate(v: unknown): string {
  if (typeof v !== "string" || !ISO_RE.test(v) || Number.isNaN(Date.parse(v)))
    throw new Refused("That date doesn't look right.");
  return v;
}

function lineExists(floor: Floor, axis: "x" | "y", id: unknown): id is string {
  return typeof id === "string" && floor.grid.some((g) => g.axis === axis && g.id === id);
}

function cleanOpening(v: unknown, key: string, floor: Floor, current: unknown): OpeningEl {
  if (!v || typeof v !== "object") throw new Refused("That opening can't be added.");
  const o = v as Record<string, unknown>;
  // A new one made here has a key of its own; one that runs through from another floor keeps that floor's key.
  // Either way it never takes the place of an opening from this floor's drawings.
  const drawn = Boolean(current) && (current as OpeningEl).added !== true;
  if (o._key !== key || drawn || !(ADDED_KEY_RE.test(key) || KEY_RE.test(key))) throw new Refused("That opening can't be added.");
  if (!lineExists(floor, "x", o.x) || !lineExists(floor, "y", o.y))
    throw new Refused("That opening isn't on this floor's grid.");
  const kind = KINDS.includes(o.kind as OpeningKind) ? (o.kind as OpeningKind) : "void";
  const note = typeof o.note === "string" ? o.note.trim().slice(0, 500) : "";
  return {
    _key: key,
    kind,
    name: (typeof o.name === "string" && o.name.trim().slice(0, 60)) || "Void",
    x: o.x,
    y: o.y,
    design: null,
    actual: faces(o.actual, false),
    added: true,
    at: isoDate(o.at),
    ...(note ? { note } : {}),
  };
}

/**
 * Every slab edge at once: an edge split where its length changes, or a piece joined back (Niko, 26 Nov 2026).
 * Pieces made in the app are checked field by field; every other edge must be exactly as stored (it is kept as
 * stored), and the drawing's outline must stay the same (lib/asbuilt/split.ts edgesProblem).
 */
function cleanEdges(value: unknown, floor: Floor): SlabEdge[] {
  const cur = floor.slab?.edges ?? [];
  if (!cur.length) throw new Refused("This floor has no slab edges.");
  if (!Array.isArray(value) || value.length < 4 || value.length > 160) throw new Refused("Those slab edges don't look right.");
  const next = value.map((v): SlabEdge => {
    const o = (v ?? {}) as Record<string, unknown>;
    if (typeof o._key !== "string" || !KEY_RE.test(o._key)) throw new Refused("Those slab edges don't look right.");
    if (cur.some((e) => e._key === o._key)) return o as unknown as SlabEdge;
    if (o.split !== "part" && o.split !== "step") throw new Refused("Only a split can add a piece of slab edge.");
    if ((o.axis !== "x" && o.axis !== "y") || !lineExists(floor, o.axis, o.ref)) throw new Refused("That grid line isn't on this floor.");
    const actual = o.actual === null || o.actual === undefined ? null : num(o.actual, 30000);
    const note = typeof o.note === "string" ? o.note.trim().slice(0, 500) : "";
    return {
      _key: o._key,
      axis: o.axis,
      ref: o.ref,
      design: num(o.design, 30000),
      ...(actual !== null ? { actual, ...(o.at ? { at: isoDate(o.at) } : {}) } : {}),
      ...(note ? { note } : {}),
      split: o.split,
    };
  });
  const problem = edgesProblem(floor, next);
  if (problem) throw new Refused(problem);
  return next.map((e) => cur.find((c) => c._key === e._key) ?? e);
}

/** Checks one change and returns the value to store (null = remove). */
function cleanValue(p: ParsedPath, value: unknown, floor: Floor, current: unknown): unknown {
  if (p.all) return cleanEdges(value, floor);
  if (!p.field) {
    // A whole opening: add one made on site, or delete one that was added here.
    if (value === null) {
      if (!current) return null;
      if ((current as OpeningEl).added !== true)
        throw new Refused("Openings from the drawings can't be deleted: mark them as not built instead.");
      return null;
    }
    return cleanOpening(value, p.key, floor, current);
  }
  if (value === null || value === undefined) return null;
  switch (p.field) {
    case "shift":
      return num(value, 20000);
    case "measured":
    case "removed":
      if (typeof value !== "boolean") throw new Refused("That change doesn't look right.");
      return value || null;
    case "free":
      if (value !== "x" && value !== "y" && value !== "xy") throw new Refused("That change doesn't look right.");
      return value;
    case "actual":
      return p.list === "slab.edges" ? num(value, 30000) : faces(value, p.list === "cores");
    case "at":
      return isoDate(value);
    case "note": {
      const t = text(value, 500);
      return t || null;
    }
    case "name": {
      const t = text(value, 60);
      if (!t) throw new Refused("Give it a name.");
      return t;
    }
    case "kind":
      if (!KINDS.includes(value as OpeningKind)) throw new Refused("That kind of opening isn't known.");
      return value;
    case "w":
    case "h": {
      const v = num(value, 30000);
      if (v < 50) throw new Refused("A column that small can't be right. Sizes are in mm: 31 cm is 310.");
      return v;
    }
    case "gx":
    case "gy": {
      const v = num(value, 40000);
      if (v < 0) throw new Refused("A gap can't be less than 0.");
      return v;
    }
    case "edges":
      return edgeFigures(value, floor);
  }
  return null;
}

/** A column's taped distances to the slab edges: each to an edge on this floor, at most one per edge. */
function edgeFigures(value: unknown, floor: Floor): EdgeFigure[] | null {
  if (!Array.isArray(value) || value.length > 8) throw new Refused("Those edge measurements don't look right.");
  const out: EdgeFigure[] = [];
  for (const item of value) {
    const o = (item ?? {}) as Record<string, unknown>;
    if (typeof o._key !== "string" || !KEY_RE.test(o._key)) throw new Refused("Those edge measurements don't look right.");
    if (typeof o.edge !== "string" || !floor.slab?.edges.some((e) => e._key === o.edge))
      throw new Refused("That slab edge isn't on this floor.");
    if (out.some((f) => f.edge === o.edge)) throw new Refused("One measurement per edge, please.");
    const d = num(o.d, 20000);
    if (d < 0) throw new Refused("A distance can't be less than 0.");
    out.push({ _key: o._key, edge: o.edge, d, ...(o.at ? { at: isoDate(o.at) } : {}) });
  }
  return out.length ? out : null;
}

function isRevisionClash(err: unknown): boolean {
  const e = err as { statusCode?: number; message?: string };
  return e?.statusCode === 409 || /revision/i.test(e?.message ?? "");
}

/**
 * Saves a set of changes to one floor in one go, and logs them with what each
 * value was before, so any change can be undone from the history.
 */
export async function saveAsBuiltAction(input: AsBuiltInput): Promise<AsBuiltResult> {
  if (!(await getAdminSession())) return fail("Your sign-in has run out. Sign in again, then try once more.");
  if (!input || typeof input.floor !== "string" || !isFloorKey(input.floor)) return fail("That floor isn't known.");
  if (!Array.isArray(input.changes) || !input.changes.length || input.changes.length > MAX_CHANGES)
    return fail("Nothing to save.");
  const summary = typeof input.text === "string" ? input.text.trim().slice(0, 300) : "";
  if (!summary) return fail("Nothing to save.");
  const el = typeof input.el === "string" ? input.el.slice(0, 40) : undefined;
  const undoOf = typeof input.undoOf === "string" ? input.undoOf.slice(0, 40) : undefined;

  const client = getBuyersClient();
  const id = floorId(input.floor);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const doc = await readFloorFull(input.floor, attempt);
    if (!doc || !doc._rev) return fail("This floor isn't set up yet. Reload the page.");

    const entries: { path: string; p: ParsedPath; before: unknown; after: unknown }[] = [];
    try {
      // The slab edges first (a split, a join, or the undo of one), so a column's figure can go onto a piece
      // of edge that comes back in the same save.
      const ordered = [...input.changes].sort((a, b) => Number(b?.path === EDGES_PATH) - Number(a?.path === EDGES_PATH));
      let work: Floor = doc;
      for (const change of ordered) {
        const p = change && typeof change.path === "string" ? parsePath(change.path) : null;
        if (!p) throw new Refused("That change can't be saved.");
        const item = p.all ? null : getItem(work, p.list, p.key);
        if (p.field && !item) throw new Refused("That item isn't on this floor any more. Reload the page.");
        const before = getAt(work, change.path);
        const after = cleanValue(p, change.value, work, item);
        entries.push({ path: change.path, p, before, after });
        if (p.all) work = { ...work, slab: { edges: after as SlabEdge[] } };
      }
      // No column may be left with a figure to a piece of edge that has gone.
      if (entries.some((e) => e.p.all)) {
        const left = new Set((work.slab?.edges ?? []).map((e) => e._key));
        const gone = new Set((doc.slab?.edges ?? []).map((e) => e._key).filter((k) => !left.has(k)));
        for (const list of ["columns", "cores"] as const) {
          for (const el of doc[list]) {
            const saved = entries.find((e) => e.p.list === list && e.p.key === el._key && e.p.field === "edges");
            const figures = (saved ? (saved.after as EdgeFigure[] | null) : el.edges) ?? [];
            if (figures.some((f) => gone.has(f.edge)))
              throw new Refused(`${el.name} ${el.x}/${el.y} has a figure to the piece of edge that would go: take it off first.`);
          }
        }
      }
    } catch (err) {
      if (err instanceof Refused) return fail(err.message);
      throw err;
    }

    const tx = client.transaction();
    tx.patch(id, (patch) => patch.ifRevisionId(doc._rev as string).setIfMissing({ log: [], openings: [] }));
    for (const e of entries) {
      if (e.p.all) {
        tx.patch(id, (patch) => patch.set({ "slab.edges": e.after }));
      } else if (e.after === null) {
        tx.patch(id, (patch) => patch.unset([e.path]));
      } else if (!e.p.field && !e.before) {
        tx.patch(id, (patch) => patch.insert("after", "openings[-1]", [e.after]));
      } else {
        tx.patch(id, (patch) => patch.set({ [e.path]: e.after }));
      }
    }
    const entry: LogEntry = {
      _key: newKey(),
      at: new Date().toISOString(),
      text: summary,
      ...(el ? { el } : {}),
      changes: JSON.stringify(entries.map((e) => ({ path: e.path, before: e.before ?? null, after: e.after ?? null }))),
      ...(undoOf ? { undoOf } : {}),
    };
    tx.patch(id, (patch) => patch.append("log", [entry]));
    const log = doc.log ?? [];
    const drop = log.length + 1 - MAX_LOG;
    if (drop > 0) {
      const oldest = log.slice(0, drop).map((l) => `log[_key=="${l._key}"]`);
      tx.patch(id, (patch) => patch.unset(oldest));
    }

    try {
      await tx.commit({ visibility: "sync" });
    } catch (err) {
      if (attempt === 0 && isRevisionClash(err)) continue;
      console.error("as-built save failed", err);
      return fail("Couldn't save just now. Check the connection and try again.");
    }
    const fresh = await readFloorForPage(input.floor);
    if (!fresh) return fail("Saved, but couldn't reload the floor. Reload the page.");
    return { ok: true, floor: fresh };
  }
  return fail("Someone else changed this floor at the same moment. Reload the page and try again.");
}

export type AllFloorsResult = { ok: true; floors: Floor[]; done: string[]; skipped: string[] } | { ok: false; error: string };

/** The openings that run through every slab. Stairs and the pool belong to their own floors. */
const RUNS_THROUGH: OpeningKind[] = ["void", "duct"];
const r1 = (v: number) => Math.round(v * 10) / 10;

/**
 * A void runs through the whole building (Niko, 12 Nov 2026: "the voids are to continue throughout the whole
 * building unless i specifically change one on one floor, it should ask me if it applies to this floor or all
 * floors"). Makes the opening `key` on every other floor the same as it now is on `floor`: added where it is
 * missing, moved, resized or renamed where it is there, taken away where it was taken away here. All floors
 * change together or not at all, and each floor logs it, so it can be undone floor by floor.
 */
export async function openingOnAllFloorsAction(input: { floor: string; key: string }): Promise<AllFloorsResult> {
  const no = (error: string): AllFloorsResult => ({ ok: false, error });
  if (!(await getAdminSession())) return no("Your sign-in has run out. Sign in again, then try once more.");
  if (!input || typeof input.floor !== "string" || !isFloorKey(input.floor)) return no("That floor isn't known.");
  if (typeof input.key !== "string" || !KEY_RE.test(input.key)) return no("That opening isn't known.");
  const key = input.key;
  const client = getBuyersClient();
  const whole = pathOf("openings", key);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const source = await readFloorFull(input.floor, attempt);
    if (!source) return no("This floor isn't set up yet. Reload the page.");
    const src = (source.openings ?? []).find((o) => o._key === key) ?? null;
    if (src && !RUNS_THROUGH.includes(src.kind)) return no("Only voids and ducts run through every floor.");
    const srcFaces = src ? (src.actual ?? src.design) : null;
    const now = new Date().toISOString();
    const done: string[] = [];
    const skipped: string[] = [];
    const tx = client.transaction();

    for (const seedFloor of SEED_FLOORS) {
      if (seedFloor.key === input.floor) continue;
      const doc = await readFloorFull(seedFloor.key, attempt);
      if (!doc || !doc._rev) {
        skipped.push(seedFloor.name);
        continue;
      }
      const id = floorId(seedFloor.key);
      const cur = (doc.openings ?? []).find((o) => o._key === key) ?? null;
      const changes: { path: string; before: unknown; after: unknown }[] = [];
      let text = "";
      if (!src || src.removed === true || !srcFaces) {
        // Taken away here (or marked as not built): it goes from the other floors too.
        if (!cur || (!cur.added && cur.removed)) continue;
        if (cur.added) changes.push({ path: whole, before: cur, after: null });
        else changes.push({ path: pathOf("openings", key, "removed"), before: cur.removed ?? null, after: true });
        text = `${cur.name}: taken away, as on the ${source.name}`;
      } else {
        if (!lineExists(doc, "x", src.x) || !lineExists(doc, "y", src.y)) {
          skipped.push(seedFloor.name);
          continue;
        }
        if (!cur || cur.added) {
          const after: OpeningEl = {
            _key: key,
            kind: src.kind,
            name: src.name,
            x: src.x,
            y: src.y,
            design: null,
            actual: { ...srcFaces },
            added: true,
            at: now,
            ...(src.note ? { note: src.note } : {}),
          };
          if (cur && sameValue({ ...cur, at: null }, { ...after, at: null })) continue;
          changes.push({ path: whole, before: cur, after });
          text = cur ? `${src.name}: made the same as on the ${source.name}` : `Added ${src.name} by ${src.x}/${src.y}, as on the ${source.name}`;
        } else {
          // On this floor's own drawings: it keeps its grid lines, and the faces are measured from them.
          const dx = (linePos(doc, "x", src.x, "actual") ?? 0) - (linePos(doc, "x", cur.x, "actual") ?? 0);
          const dy = (linePos(doc, "y", src.y, "actual") ?? 0) - (linePos(doc, "y", cur.y, "actual") ?? 0);
          const faces = { l: r1(srcFaces.l + dx), r: r1(srcFaces.r + dx), t: r1(srcFaces.t + dy), b: r1(srcFaces.b + dy) };
          if (!sameValue(cur.actual ?? null, faces))
            changes.push(
              { path: pathOf("openings", key, "actual"), before: cur.actual ?? null, after: faces },
              { path: pathOf("openings", key, "at"), before: cur.at ?? null, after: now },
            );
          if (cur.name !== src.name) changes.push({ path: pathOf("openings", key, "name"), before: cur.name, after: src.name });
          if (cur.kind !== src.kind) changes.push({ path: pathOf("openings", key, "kind"), before: cur.kind, after: src.kind });
          if (cur.removed) changes.push({ path: pathOf("openings", key, "removed"), before: true, after: null });
          if (!changes.length) continue;
          text = `${src.name}: made the same as on the ${source.name}`;
        }
      }
      tx.patch(id, (patch) => patch.ifRevisionId(doc._rev as string).setIfMissing({ log: [], openings: [] }));
      for (const c of changes) {
        if (c.after === null) tx.patch(id, (patch) => patch.unset([c.path]));
        else if (c.path === whole && !c.before) tx.patch(id, (patch) => patch.insert("after", "openings[-1]", [c.after]));
        else tx.patch(id, (patch) => patch.set({ [c.path]: c.after }));
      }
      const entry: LogEntry = { _key: newKey(), at: now, text, el: key, changes: JSON.stringify(changes) };
      tx.patch(id, (patch) => patch.append("log", [entry]));
      done.push(seedFloor.name);
    }

    if (done.length) {
      try {
        await tx.commit({ visibility: "sync" });
      } catch (err) {
        if (attempt === 0 && isRevisionClash(err)) continue;
        console.error("as-built all-floors save failed", err);
        return no("Couldn't save just now. Check the connection and try again.");
      }
    }
    return { ok: true, floors: await readFloors(), done, skipped };
  }
  return no("Someone else changed a floor at the same moment. Reload the page and try again.");
}
