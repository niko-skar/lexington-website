import {
  boxOf,
  chainLineOf,
  chainLines,
  chainOf,
  faceToward,
  findBox,
  fixedColumnOf,
  freeOn,
  gapFit,
  resolveFloor,
  type TapeEl,
  type TapeItem,
  type TapeList,
} from "./geometry";
import { applyChanges, parsePath, pathOf } from "./paths";
import type { Axis, Change, CoreFaces, EdgeFigure, Faces, Floor, FreeAxes } from "./types";

/**
 * Moving one column, wall or lift core on its own (Niko, 19 Dec 2026: "i need to be able to freely move columns on
 * the as built, right now i can't click and drag it, and when i change any of the numbers the whole gridline changes
 * not just the column position"). Nothing else moves: not its grid lines, not the columns next to it, not the slab
 * edges.
 */

const has = (v: number | null | undefined): v is number => v !== null && v !== undefined;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Its axes moved on its own, with more added. */
export function freeWith(el: TapeEl, axes: Axis[]): FreeAxes {
  const x = freeOn(el, "x") || axes.includes("x");
  const y = freeOn(el, "y") || axes.includes("y");
  return x && y ? "xy" : x ? "x" : "y";
}

/** The column everything on the floor is measured from can't be moved. */
export function canMove(floor: Floor, list: TapeList, key: string): boolean {
  return !(list === "columns" && fixedColumnOf(floor)?._key === key);
}

/** The ones either side of an item along a row (x) or down a line (y). */
function neighbours(floor: Floor, it: TapeItem, axis: Axis): { prev?: TapeItem; next?: TapeItem } {
  const chain = chainOf(floor, axis, chainLineOf(floor, axis, it));
  const i = chain.findIndex((c) => c.list === it.list && c.el._key === it.el._key);
  if (i < 0) return {};
  return { prev: i > 0 ? chain[i - 1] : undefined, next: i < chain.length - 1 ? chain[i + 1] : undefined };
}

export interface ColumnMove {
  /** Everything to save, in one go (one entry in the history, so one undo). */
  changes: Change[];
  /** How far it moves in the end, mm: snapped, and stopped at the column next to it or a slab edge it was taped to. */
  dx: number;
  dy: number;
}

/**
 * A drag: moves an item by about (dx, dy) mm on the plan, snapped so it stands a round `step` from the one before it
 * (or after it, or from its grid line when it stands alone). Its faces from its grid lines move by that much, and so
 * does every figure already taped from it the way it moved: a gap to a neighbour, a distance to a slab edge. Each
 * figure then fits exactly as well as before, so nothing else on the floor can move. No figure is made up.
 * Null when it can't move (or doesn't).
 */
export function columnMove(
  floor: Floor,
  list: TapeList,
  key: string,
  dx: number,
  dy: number,
  step: number,
  at: string,
): ColumnMove | null {
  const el = findBox(floor, list, key) as TapeEl | undefined;
  if (!el || !canMove(floor, list, key)) return null;
  const box = boxOf(floor, el, "actual");
  if (!box) return null;
  const me: TapeItem = { list, el };
  const stored = el.actual ?? el.design;
  const faces: Faces | CoreFaces = { ...stored };
  const edges: EdgeFigure[] | null = el.edges ? el.edges.map((f) => ({ ...f })) : null;
  let edgesMoved = false;
  const gapChanges: Change[] = [];
  const out = { x: 0, y: 0 };
  const snap = (v: number) => Math.round(v / step) * step;

  for (const axis of ["x", "y"] as const) {
    const want = axis === "x" ? dx : dy;
    if (!want) continue;
    const { prev, next } = neighbours(floor, me, axis);
    const lo = axis === "x" ? "x0" : "y0";
    const hi = axis === "x" ? "x1" : "y1";
    const pb = prev ? boxOf(floor, prev.el, "actual") : null;
    const nb = next ? boxOf(floor, next.el, "actual") : null;
    const before = pb ? box[lo] - pb[hi] : null;
    const after = nb ? nb[lo] - box[hi] : null;

    const near = axis === "x" ? stored.l : stored.t;
    let d =
      before !== null ? snap(before + want) - before : after !== null ? after - snap(after - want) : snap(near + want) - near;
    // Never into the column next to it, nor past a slab edge it was taped to.
    let min = before !== null ? -before : -Infinity;
    let max = after !== null ? after : Infinity;
    for (const f of edges ?? []) {
      const edge = floor.slab?.edges.find((e) => e._key === f.edge);
      if (!edge || edge.axis !== axis) continue;
      const face = faceToward(floor, el, edge);
      if (face === "r" || face === "b") max = Math.min(max, f.d);
      else if (face === "l" || face === "t") min = Math.max(min, -f.d);
    }
    d = Math.min(max, Math.max(min, d));
    if (Math.abs(d) < 0.5) continue;
    out[axis] = d;

    if (axis === "x") Object.assign(faces, { l: stored.l + d, r: stored.r + d });
    else Object.assign(faces, { t: stored.t + d, b: stored.b + d });
    // The gaps taped to it (the one before is kept on it, the one after on the next one).
    const field = axis === "x" ? "gx" : "gy";
    const mine = el[field];
    const theirs = next?.el[field];
    if (prev && has(mine)) gapChanges.push({ path: pathOf(list, key, field), value: Math.max(0, Math.round(mine + d)) });
    if (next && has(theirs))
      gapChanges.push({ path: pathOf(next.list, next.el._key, field), value: Math.max(0, Math.round(theirs - d)) });
    for (const f of edges ?? []) {
      const edge = floor.slab?.edges.find((e) => e._key === f.edge);
      if (!edge || edge.axis !== axis) continue;
      const face = faceToward(floor, el, edge);
      if (!face) continue;
      f.d = Math.max(0, Math.round(face === "r" || face === "b" ? f.d - d : f.d + d));
      edgesMoved = true;
    }
  }

  if (!out.x && !out.y) return null;
  const changes: Change[] = [
    { path: pathOf(list, key, "actual"), value: { ...faces, l: r1(faces.l), r: r1(faces.r), t: r1(faces.t), b: r1(faces.b) } },
    ...gapChanges,
  ];
  if (edgesMoved) changes.push({ path: pathOf(list, key, "edges"), value: edges });
  changes.push({ path: pathOf(list, key, "at"), value: at });
  return { changes, dx: out.x, dy: out.y };
}

// ---- figures typed in a column's own panel ----------------------------------------------------------------------

/** How far the grid lines across this way moved (the two ways are worked out apart). */
const linesMoved = (a: Map<string, number>, b: Map<string, number>, axis: Axis) => {
  let most = 0;
  for (const [k, v] of a) if (k.startsWith(`${axis}:`)) most = Math.max(most, Math.abs(v - (b.get(k) ?? v)));
  return most;
};

/** A figure further out than this from the others is a clash: typing it again is putting it right. */
const CLASH_MM = 30;
/** Moving on its own mustn't put it further than this from where its figures would hold it on its grid lines. */
const OWN_JUMP_MM = 50;

type Side = "prev" | "next";

/**
 * Its faces from its grid line once `after` is saved, so that the gaps taped to it this way (on `sides`) fit the
 * ones either side where they stand now, each as far out as it was before (so it pulls no grid line any
 * differently): a new gap exactly, and so is one typed again over a clash. Halfway between, if two say different
 * things. Null when no gap is taped to it on those sides.
 */
function keptFaces(before: Floor, after: Floor, it: TapeItem, axis: Axis, sides: Side[]): Faces | CoreFaces | null {
  const el = findBox(after, it.list, it.el._key) as TapeEl | undefined;
  if (!el) return null;
  const { prev, next } = neighbours(after, { list: it.list, el }, axis);
  const field = axis === "x" ? "gx" : "gy";
  const now = resolveFloor(before);
  const f = el.actual ?? el.design;
  const size = axis === "x" ? (has(el.w) ? el.w : f.r - f.l) : has(el.h) ? el.h : f.b - f.t;
  // Where the plan should have the gap: as typed, as far out as it was.
  const target = (holder: TapeItem, typed: number) => {
    const was = (findBox(before, holder.list, holder.el._key) as TapeEl | undefined)?.[field];
    if (!has(was)) return typed;
    const off = gapFit(before, axis, holder.el._key)?.off ?? 0;
    return Math.abs(was - typed) >= 0.05 && Math.abs(off) > CLASH_MM ? typed : typed + off;
  };
  const want: number[] = [];
  const mine = el[field];
  const pb = prev ? now.boxes.get(`${prev.list}:${prev.el._key}`) : undefined;
  if (sides.includes("prev") && prev && pb && has(mine))
    want.push((axis === "x" ? pb.x1 : pb.y1) + target({ list: it.list, el }, mine) + size / 2);
  const theirs = next ? (next.el as TapeEl)[field] : undefined;
  const nb = next ? now.boxes.get(`${next.list}:${next.el._key}`) : undefined;
  if (sides.includes("next") && next && nb && has(theirs))
    want.push((axis === "x" ? nb.x0 : nb.y0) - target(next, theirs) - size / 2);
  if (!want.length) return null;
  const c = want.reduce((a, b) => a + b, 0) / want.length;
  const line = now.lines.get(`${axis}:${axis === "x" ? el.x : el.y}`);
  if (line === undefined) return null;
  return axis === "x"
    ? { ...f, l: r1(c - size / 2 - line), r: r1(c + size / 2 - line) }
    : { ...f, t: r1(c - size / 2 - line), b: r1(c + size / 2 - line) };
}

export interface PanelOption {
  /** What else it saves. */
  changes: Change[];
  /** 0 on its own, 1 faces kept (both figures), 2 (the one before), 3 (the one after), 9 nothing else. */
  rank: number;
  /** How far the grid lines move, mm. */
  lines: number;
  /** How far the figures just typed come out from where they should (as typed, or as far out as before), mm. */
  miss: number;
  floor: Floor;
}

/**
 * What else to save with sizes and gaps typed in one item's panel, so that they move that item (and any column
 * taped from it), not a grid line (Niko, 19 Dec 2026). For each way the figures run, the best of:
 *  - it moves on its own from now on: its figures place only it. This is how it goes wherever no figure of its own
 *    was holding a grid line, which is every floor measured since the fixed point came in;
 *  - its faces move so that its figures go on holding the grid lines just as before (both, or one of them);
 *  - nothing else, as before.
 * On its own whenever the grid lines stay put that way; else the grid lines stay put (or move least) and the figures
 * just typed come out as typed.
 * Where its figures and the ones next to it don't add up (the ground and 1st floors), something has to give.
 * For the fixed point, the one at the other end of each gap moves instead.
 */
export function panelChoices(
  floor: Floor,
  list: TapeList,
  key: string,
  changes: Change[],
): { it: TapeItem; axis: Axis; options: PanelOption[]; best: PanelOption }[] {
  const out: { it: TapeItem; axis: Axis; options: PanelOption[]; best: PanelOption }[] = [];
  let after = applyChanges(floor, changes);
  const me = findBox(after, list, key) as TapeEl | undefined;
  if (!me) return out;
  const axes = new Set<Axis>();
  const typedNow = new Set<string>();
  for (const c of changes) {
    const p = parsePath(c.path);
    if (!p?.field) continue;
    if ((p.field === "gx" || p.field === "gy") && c.value !== null) typedNow.add(`${p.field}:${p.key}`);
    // The ways its own figures changed: its size, its gap from the one before, the next one's gap to it.
    for (const axis of ["x", "y"] as const) {
      const gap = axis === "x" ? "gx" : "gy";
      const next = neighbours(after, { list, el: me }, axis).next;
      if (p.key === key && (p.field === gap || p.field === (axis === "x" ? "w" : "h"))) axes.add(axis);
      if (next && p.key === next.el._key && p.field === gap) axes.add(axis);
    }
  }
  const targets: { it: TapeItem; axis: Axis }[] = [];
  for (const axis of axes) {
    if (canMove(floor, list, key)) {
      targets.push({ it: { list, el: me }, axis });
      continue;
    }
    const field = axis === "x" ? "gx" : "gy";
    const { prev, next } = neighbours(after, { list, el: me }, axis);
    if (prev && has(me[field])) targets.push({ it: prev, axis });
    if (next && has((next.el as TapeEl)[field])) targets.push({ it: next, axis });
  }
  const lines = resolveFloor(floor).lines;
  for (const { it, axis } of targets) {
    const cur = findBox(after, it.list, it.el._key) as TapeEl | undefined;
    if (!cur || !canMove(floor, it.list, cur._key) || freeOn(cur, axis)) continue;
    const field = axis === "x" ? "gx" : "gy";
    const { next } = neighbours(after, { list: it.list, el: cur }, axis);
    // The gaps typed just now on this item this way, and where each should come out: as typed, or (typed again
    // over a figure that fitted) as far out as the one before it.
    const should = new Map<string, number>();
    for (const k of [cur._key, next?.el._key]) {
      if (!k || !typedNow.has(`${field}:${k}`)) continue;
      const off = gapFit(floor, axis, k)?.off;
      should.set(k, off !== undefined && Math.abs(off) <= CLASH_MM ? off : 0);
    }
    const plans: { changes: Change[]; rank: number }[] = [
      { changes: [{ path: pathOf(it.list, cur._key, "free"), value: freeWith(cur, [axis]) }], rank: 0 },
    ];
    ([["prev", "next"], ["prev"], ["next"]] as Side[][]).forEach((sides, i) => {
      const faces = keptFaces(floor, after, { list: it.list, el: cur }, axis, sides);
      if (faces) plans.push({ changes: [{ path: pathOf(it.list, cur._key, "actual"), value: faces }], rank: 1 + i });
    });
    plans.push({ changes: [], rank: 9 });
    const options: PanelOption[] = [];
    for (const c of plans) {
      const f = c.changes.length ? applyChanges(after, c.changes) : after;
      let miss = 0;
      for (const [k, want] of should) miss += Math.abs((gapFit(f, axis, k)?.off ?? 0) - want);
      options.push({ ...c, floor: f, lines: linesMoved(lines, resolveFloor(f).lines, axis), miss });
      // On its own, with nothing moved and everything as typed: nothing can do better.
      if (c.rank === 0 && options[0].lines <= 0.5 && options[0].miss <= 0.5) break;
    }
    // On its own whenever that leaves the grid lines where they are (and doesn't send it off after an old figure
    // that was well out). Else whichever leaves them where they are and the figures just typed most as typed; else
    // whichever moves them least (each mm counts double against the figures coming out wrong).
    const centre = (o: PanelOption) => {
      const b = resolveFloor(o.floor).boxes.get(`${it.list}:${cur._key}`);
      return b ? (axis === "x" ? b.x0 + b.x1 : b.y0 + b.y1) / 2 : 0;
    };
    const own = options[0];
    const kept = options.find((o) => o.rank >= 1 && o.rank <= 3);
    const still = options.filter((o) => o.lines <= 0.5);
    const cost = (o: PanelOption) => (still.length ? o.miss : 2 * o.lines + o.miss);
    const best =
      own.lines <= 0.5 && (!kept || Math.abs(centre(own) - centre(kept)) <= OWN_JUMP_MM)
        ? own
        : (still.length ? still : options).sort((a, b) =>
            Math.abs(cost(a) - cost(b)) > 0.5 ? cost(a) - cost(b) : a.rank - b.rank,
          )[0];
    out.push({ it: { list: it.list, el: cur }, axis, options, best });
    after = best.floor;
  }
  return out;
}

/** See panelChoices: what else to save. */
export function panelChanges(floor: Floor, list: TapeList, key: string, changes: Change[]): Change[] {
  return panelChoices(floor, list, key, changes).flatMap((c) => c.best.changes);
}

/** The same for a whole line taped at once: each item whose figures changed, in turn along the line. */
export function lineChanges(floor: Floor, items: TapeItem[], changes: Change[]): Change[] {
  const extra: Change[] = [];
  for (const it of items) extra.push(...panelChanges(floor, it.list, it.el._key, [...changes, ...extra]));
  return extra;
}

/**
 * Whether gaps typed on this floor still hold its grid lines: a gap between two items that both stand on their grid
 * lines (on the ground and 1st floors, typed before 19 Dec 2026).
 */
export function linesHeld(floor: Floor): boolean {
  const fixed = fixedColumnOf(floor)?._key;
  const onLines = (it: TapeItem, axis: Axis) => it.el._key === fixed || !freeOn(it.el, axis);
  return (["x", "y"] as const).some((axis) =>
    chainLines(floor, axis).some((id) => {
      const chain = chainOf(floor, axis, id);
      return chain.some((it, i) => {
        const prev = chain[i - 1];
        return !!prev && has(axis === "x" ? it.el.gx : it.el.gy) && onLines(it, axis) && onLines(prev, axis);
      });
    }),
  );
}
