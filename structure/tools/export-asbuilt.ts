// Turns the as-built record into plain positions for the structural model, using the as-built
// app's own geometry code (lexington-site/lib/asbuilt/geometry.ts), so the model sits exactly where
// the as-built page draws things: taped figures where they were taped, the drawing elsewhere.
//
//   node structure/tools/export-asbuilt.ts [backup.json] > structure/model/asbuilt.json
//
// With no argument it reads the seed (the drawing only). With the as-built page's full backup
// (/admin/asbuilt/export?format=json) it uses every tape taken on site.
import { readFileSync } from "node:fs";
import { boxOf, gridLines, linePos, slabCorners, isMeasured, edgeMeasured, edgePos } from "../../lexington-site/lib/asbuilt/geometry.ts";

const arg = process.argv[2];
const raw = JSON.parse(readFileSync(arg ?? new URL("../../lexington-site/lib/asbuilt/seed.json", import.meta.url), "utf8"));
const floors: any[] = (raw.floors ?? raw).slice().sort((a: any, b: any) => a.order - b.order);
const r1 = (v: number) => Math.round(v * 10) / 10;
const box = (b: any) => (b ? [r1(b.x0), r1(b.y0), r1(b.x1), r1(b.y1)] : null);

// Pieces of one slab edge split in the app (lib/asbuilt/split.ts) are joined by "step" edges; an unmeasured piece
// follows the measured pieces of its group (geometry.ts resolveFloor), so the 3D editor moves it with them.
function edgeGroups(edges: any[]): Map<string, string> {
  const up = new Map<string, string>();
  const root = (k: string): string => (up.has(k) ? root(up.get(k)!) : k);
  edges.forEach((step, k) => {
    if (step.split !== "step") return;
    const a = edges[(k - 1 + edges.length) % edges.length];
    const b = edges[(k + 1) % edges.length];
    if (a === b || a.axis !== b.axis || a.ref !== b.ref) return;
    const ra = root(a._key), rb = root(b._key);
    if (ra !== rb) up.set(rb, ra);
  });
  return new Map(edges.map((e) => [e._key, root(e._key)]));
}

// The figures taped from a column's or lift core's face to a slab edge.
function figuresTo(f: any, key: string) {
  return [...(f.columns ?? []), ...(f.cores ?? [])].flatMap((el: any) =>
    (el.edges ?? []).filter((x: any) => x.edge === key).map((x: any) => ({ from: el.x ? `${el.name} ${el.x}/${el.y}` : el.name, d: x.d, at: x.at ?? null })),
  );
}

const out = floors.map((f) => {
  const grid = (axis: "x" | "y") =>
    gridLines(f, axis).map((g: any) => ({ id: g.id, design: g.design, pos: r1(linePos(f, axis, g.id, "actual") ?? g.design), measured: !!g.measured }));
  const slabEdges: any[] = f.slab?.edges ?? [];
  const groups = edgeGroups(slabEdges);
  return {
    key: f.key,
    name: f.name,
    short: f.short,
    order: f.order,
    level: f.level,
    source: f.source,
    notes: f.notes ?? [],
    grid: { x: grid("x"), y: grid("y") },
    outline: slabCorners(f, "actual")?.map(([x, y]: number[]) => [r1(x), r1(y)]) ?? null,
    outlineDesign: slabCorners(f, "design")?.map(([x, y]: number[]) => [r1(x), r1(y)]) ?? null,
    edgesMeasured: slabEdges.filter((e: any) => edgeMeasured(f, e)).length,
    // Each slab edge in order round the outline (corner i is where edge i meets edge i + 1): its grid line, the
    // drawing's and the taped distance from it, and where it is as built (pos, mm on its axis) after the app's fit.
    edges: slabEdges.map((e: any) => ({
      key: e._key, axis: e.axis, ref: e.ref, design: e.design, actual: e.actual ?? null, split: e.split ?? null,
      at: e.at ?? null, note: e.note ?? null, group: groups.get(e._key),
      pos: r1(edgePos(f, e, "actual") ?? edgePos(f, e, "design") ?? 0), posDesign: r1(edgePos(f, e, "design") ?? 0),
      measured: edgeMeasured(f, e), figures: figuresTo(f, e._key),
    })),
    columns: (f.columns ?? []).map((c: any) => ({
      key: c._key, name: c.name, kind: c.kind, ref: `${c.x}/${c.y}`, ends: !!c.ends,
      box: box(boxOf(f, c, "actual")), design: box(boxOf(f, c, "design")), measured: isMeasured(c), note: c.note ?? null,
    })),
    cores: (f.cores ?? []).map((c: any) => ({
      key: c._key, name: c.name, ref: `${c.x}/${c.y}`, box: box(boxOf(f, c, "actual")), design: box(boxOf(f, c, "design")),
      wall: (c.actual ?? c.design).wall, door: c.door ?? null, measured: isMeasured(c),
    })),
    openings: (f.openings ?? []).filter((o: any) => !o.removed).map((o: any) => ({
      key: o._key, name: o.name, kind: o.kind, ref: `${o.x}/${o.y}`, box: box(boxOf(f, o, "actual")),
    })),
  };
});
process.stdout.write(JSON.stringify({ source: arg ? `backup: ${arg}` : "seed (drawing figures only)", exported: new Date().toISOString(), floors: out }, null, 1));
