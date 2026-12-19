"""Design options: five looks for The Lexington on the structure as built, for the 3D page's Design menu.

What is poured stays as it is in all five (Site.free_zone): every slab up to and including the 2nd floor; from G
to N the 3rd floor slab as well (its edges taped on 12 Nov); every column and both lift cores. What is not poured is
free: the slabs from the 3rd floor up between B and G, from the 4th floor up between G and N, and the roof. The two
lowest floors' walls and windows stay as the as-built model has them; each option dresses the rest.

1. Warm modern: today's slab edges exactly, as the as-built record has them (the plans' figures for the floors not
   poured). The rooms and balconies are the as-built skin's (the architect's window lines), except that no room is
   left without a slab over it: that strip becomes a planted terrace. New outside: pale stone-clad boxes with
   full-height glass behind timber fins on the west front, timber-lined balconies, bronze frames, white floor bands,
   planters, palms and a timber pergola on the roof.
2. One deep slab: every slab not yet poured gets the same front edge, FRONT_O2 past grid 7 (as deep as the
   drawings' own cantilevers already go), so one set of edge formwork does every floor. 1.7 m deep balconies stand in
   the same bays on every floor (C-D, G-H, L-M), the rooms run out to the slab edge in the others, the core bays
   (D-F, H-K) are dark stone; a balcony wraps round the C-D corner over the pool; the 7th floor's penthouses are set
   back behind covered terraces. Crisp white floor bands, grey stone, black frames, timber in the balconies.
3. The wave: the slabs not yet poured curve in and out along the front, each floor's wave shifted along from the one
   below so the front ripples. Where the wave swings out, the glass runs straight just outside the columns with a
   balcony up to 2.4 m deep in front; where it swings in, the room runs out to curved glass. Planted edges, living
   walls on the ends, a sky pool on the roof facing the sunset. The crests reach 2.6 m past grid 7: those slabs
   need the engineer (post-tensioned, or deeper).
4. The crystal: the slabs not yet poured zigzag along the front, a point in the middle of every bay on one floor
   and over the columns on the next. The rooms run out to faceted glass where two floors' folds overlap; the points
   past them are small pointed balconies. White, champagne frames, gold slab edges; a glass lounge and a
   reflecting pool on the roof.
5. The vertical forest: in each bay the slab not yet poured juts out 3 m or stops 0.6 m out, swapping floor by
   floor in a checkerboard. The glass runs straight 0.6 m out; every deep slab is a two-storey-high terrace with
   a tree in a big planter. An orchard on the roof.

The rule all five keep: a room has a slab over it. Positions are mm here and metres in the output (the viewer's
frame: x, y as the as-built record, z up).

    python3 structure/tools/refresh_architecture.py      # re-makes viewer-data.json's skin and designs.json
"""
from __future__ import annotations

import json
import math

from shapely.geometry import LineString, Point, Polygon
from shapely.geometry import box as sbox
from shapely.ops import unary_union

from . import facade as F
from .building import model_file

MITRE = 2  # shapely join style
WALL_T = F.WALL_T
GLASS_GAP = 200.0  # mm: where a balcony is, the glass line is this far past grid 7 (just clear of the columns)
LOGGIA_MIN = 1150.0  # mm: a balcony shallower than this is no balcony; the room runs out instead
FRONT_O2 = 1925.0  # mm past grid 7: the drawings' deepest typical cantilever (the 1st floor's are up to 2000)
WAVE = dict(mid=1750.0, amp=(450.0, 650.0, 850.0), length=12300.0, shift=2 * math.pi / 5)
CRYSTAL = dict(lo=600.0, hi=2600.0)  # mm past grid 7: the folds' valleys and points
FOREST = dict(shallow=600.0, deep=3000.0)  # mm past grid 7: the checkerboard's two edges

KEYS = ("o1", "o2", "o3", "o4", "o5")
NAMES = {
    "o1": "Option 1 \u00B7 Warm modern",
    "o2": "Option 2 \u00B7 One deep slab",
    "o3": "Option 3 \u00B7 The wave",
    "o4": "Option 4 \u00B7 The crystal",
    "o5": "Option 5 \u00B7 The vertical forest",
}
LABELS = {  # the page's buttons
    "o1": "1 \u00B7 Warm modern",
    "o2": "2 \u00B7 Deep slab",
    "o3": "3 \u00B7 The wave",
    "o4": "4 \u00B7 Crystal",
    "o5": "5 \u00B7 Forest",
}


def r(v, n=3):
    return round(float(v), n)


def polys(g):
    return F._polys(g)


def tidy(g, d=100.0, min_area=1.5e6):
    """g less any part thinner than 2d (slivers left where outlines nearly meet); square corners stay square."""
    if g is None or g.is_empty:
        return Polygon()
    o = g.buffer(-d, join_style=MITRE).buffer(d, join_style=MITRE)
    keep = [p for p in polys(o) if p.area >= min_area]
    return unary_union(keep) if keep else Polygon()


def rects(g):
    """A square-cornered region as rectangles (x0, y0, x1, y1), strips along x."""
    out = []
    for p in polys(g):
        rings = [p.exterior, *p.interiors]
        xs = sorted({round(x, 1) for ring in rings for x, _ in ring.coords})
        ys = sorted({round(y, 1) for ring in rings for _, y in ring.coords})
        for j in range(len(ys) - 1):
            yc = (ys[j] + ys[j + 1]) / 2
            run = None
            for i in range(len(xs) - 1):
                inside = p.contains(Point((xs[i] + xs[i + 1]) / 2, yc))
                if inside and run is None:
                    run = xs[i]
                elif not inside and run is not None:
                    out.append((run, ys[j], xs[i], ys[j + 1]))
                    run = None
            if run is not None:
                out.append((run, ys[j], xs[-1], ys[j + 1]))
    return out


def hsh(*v):
    """A repeatable 0..1 number from a position (to vary plants and trees without randomness)."""
    s = math.sin(sum(x * k for x, k in zip(v, (12.9898, 78.233, 37.719, 4.581)))) * 43758.5453
    return s - math.floor(s)


def front_y(S, x, y_min):
    """The furthest y of slab S on the line at x, past y_min (its front edge there), or None."""
    cut = S.intersection(LineString([(x, y_min), (x, y_min + 10000)]))
    ys = [y for g in getattr(cut, "geoms", [cut]) if not g.is_empty for _, y in g.coords]
    return max(ys) if ys else None


# --------------------------------------------------------------------------------------------------- output
class Out:
    """One option's parts, mm in, metres out: walls (any box: walls, fins, planters, decks, trees), windows,
    downlights and palms. Every part has the level it belongs to, for the page's floor slider."""

    def __init__(self):
        self.walls, self.windows, self.lights, self.palms = [], [], [], []

    def wall(self, level, kind, a, b, z0, z1, t, **kw):
        if math.hypot(b[0] - a[0], b[1] - a[1]) < 10 or z1 - z0 < 5 or t < 1:
            return
        d = dict(level=level, kind=kind, a=[r(a[0] / 1000), r(a[1] / 1000)], b=[r(b[0] / 1000), r(b[1] / 1000)],
                 z0=r(z0 / 1000), z1=r(z1 / 1000), t=r(t / 1000))
        d.update(kw)
        self.walls.append(d)

    def hbox(self, level, kind, x0, y0, x1, y1, z0, z1):
        """A box lying flat (a soffit, a deck, a pergola slat), long side along x or y."""
        if x1 - x0 >= y1 - y0:
            self.wall(level, kind, (x0, (y0 + y1) / 2), (x1, (y0 + y1) / 2), z0, z1, y1 - y0)
        else:
            self.wall(level, kind, ((x0 + x1) / 2, y0), ((x0 + x1) / 2, y1), z0, z1, x1 - x0)

    def post(self, level, kind, x, y, z0, z1, w=150.0):
        self.wall(level, kind, (x - w / 2, y), (x + w / 2, y), z0, z1, w)

    def window(self, level, a, b, n, z0, z1, kind="sliding", panes=2, inner=True, fr=None, fw=None, tg=None):
        if math.hypot(b[0] - a[0], b[1] - a[1]) < 300 or z1 - z0 < 300:
            return
        d = dict(level=level, a=[r(a[0] / 1000), r(a[1] / 1000)], b=[r(b[0] / 1000), r(b[1] / 1000)], n=[n[0], n[1]],
                 z0=r(z0 / 1000), z1=r(z1 / 1000), t=r(WALL_T / 1000), kind=kind, panes=int(max(1, panes)), inner=bool(inner),
                 src="design")
        if fr:
            d["fr"] = [r(fr[0] / 1000), r(fr[1] / 1000)]
        if fw:
            d["fw"] = r(fw / 1000)  # the frame's width, when not the usual 55 mm
        if tg is not None:
            d["tg"] = int(tg)  # which glass tint, so a run of panes reads as one room behind them
        self.windows.append(d)

    def light(self, level, x, y, z):
        self.lights.append([r(x / 1000, 2), r(y / 1000, 2), r(z / 1000, 2), level])

    def palm(self, level, x, y, z, h):
        self.palms.append([r(x / 1000, 2), r(y / 1000, 2), r(z / 1000, 2), r(h / 1000, 2), level])

    def tree(self, level, x, y, z, h, big=False):
        """A shade tree: trunk and a crown of a few leaf masses, sizes varied by where it stands."""
        k = hsh(x, y)
        s = h * (0.5 if big else 0.42)
        self.post(level, "trunk", x, y, z, z + h * 0.55, 220 if big else 160)
        for i, (dx, dy, zf, f, kind) in enumerate([(0, 0, 0.42, 1.0, "green"), (0.18, -0.1, 0.62, 0.72, "green2"),
                                                     (-0.16, 0.14, 0.6, 0.66, "green"), (0.02, 0.05, 0.8, 0.5, "green2")]):
            a = (k + i * 0.37) * math.pi
            c, sn = math.cos(a), math.sin(a)
            L = s * f
            cx, cy = x + dx * s, y + dy * s
            self.wall(level, kind, (cx - c * L / 2, cy - sn * L / 2), (cx + c * L / 2, cy + sn * L / 2),
                      z + h * zf, z + h * zf + L * 0.62, L * 0.86)

    def plants(self, level, a, b, z, w, h0=250.0, h1=600.0, bloom=0.0):
        """Leafy plants along a planter from a to b: clumps of different heights (some in flower)."""
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        if L < 300:
            return
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        s = 0.0
        i = 0
        while s < L - 100:
            k = hsh(a[0] + ux * s, a[1] + uy * s, i)
            step = min(L - s, 600 + 800 * k)
            kind = "green" if i % 2 == 0 else "green2"
            ht = h0 + (h1 - h0) * hsh(k, 7.1)
            ww = w * (0.75 + 0.25 * hsh(k, 2.2))
            p = (a[0] + ux * s, a[1] + uy * s)
            q = (a[0] + ux * (s + step), a[1] + uy * (s + step))
            self.wall(level, kind, p, q, z, z + ht, ww)
            if hsh(k, i, 3.3) < bloom:
                # a few flowers on top of the clump
                m = s + step * (0.25 + 0.5 * hsh(k, 5.5))
                fl = min(step * 0.6, 200 + 220 * hsh(k, 9.1))
                c = (a[0] + ux * m, a[1] + uy * m)
                self.wall(level, "bloom", (c[0] - ux * fl / 2, c[1] - uy * fl / 2), (c[0] + ux * fl / 2, c[1] + uy * fl / 2),
                          z + ht - 60, z + ht + 70, ww * 0.6)
            s += step * 0.82  # clumps overlap
            i += 1

    def planter(self, level, a, b, nin, z, w=450.0, h=500.0, inset=0.0, kind="planter", bloom=0.0, tall=600.0):
        """A planter box along a slab edge a-b, `inset` in from it (nin: the unit normal into the slab), planted."""
        o = inset + w / 2
        A = (a[0] + nin[0] * o, a[1] + nin[1] * o)
        B = (b[0] + nin[0] * o, b[1] + nin[1] * o)
        self.wall(level, kind, A, B, z, z + h, w)
        self.plants(level, A, B, z + h, w - 60, 200.0, tall, bloom)

    def pergola(self, level, x0, y0, x1, y1, z, h=2700.0, kind="timber", step=550.0):
        """Posts, two beams and slats across (the slats run the short way)."""
        zt = z + h
        along_x = x1 - x0 >= y1 - y0
        L = (x1 - x0) if along_x else (y1 - y0)
        n = max(1, round(L / 3500))
        for k in range(n + 1):
            for side in (0, 1):
                if along_x:
                    self.post(level, kind, x0 + 100 + (L - 200) * k / n, y0 + 100 if side == 0 else y1 - 100, z, zt - 250, 160)
                else:
                    self.post(level, kind, x0 + 100 if side == 0 else x1 - 100, y0 + 100 + (L - 200) * k / n, z, zt - 250, 160)
        if along_x:
            for yy in (y0 + 100, y1 - 100):
                self.hbox(level, kind, x0, yy - 70, x1, yy + 70, zt - 250, zt - 50)
            m = int((x1 - x0) // step)
            for k in range(m + 1):
                xx = x0 + 150 + (x1 - x0 - 300) * k / max(1, m)
                self.hbox(level, kind, xx - 30, y0 - 150, xx + 30, y1 + 150, zt - 50, zt + 120)
        else:
            for xx in (x0 + 100, x1 - 100):
                self.hbox(level, kind, xx - 70, y0, xx + 70, y1, zt - 250, zt - 50)
            m = int((y1 - y0) // step)
            for k in range(m + 1):
                yy = y0 + 150 + (y1 - y0 - 300) * k / max(1, m)
                self.hbox(level, kind, x0 - 150, yy - 30, x1 + 150, yy + 30, zt - 50, zt + 120)


# --------------------------------------------------------------------------------------------------- the site
class Site:
    """The building as the as-built record has it, and what of it is poured."""

    def __init__(self, b):
        self.b = b
        self.levels = [lv for lv in b.levels]
        self.by = {lv.key: lv for lv in b.levels}
        ref = self.by.get("4") or b.levels[-1]
        self.gx = b.grid_lookup(ref, "x")
        self.gy = b.grid_lookup(ref, "y")
        self.Y7 = self.gy["7"]
        self.XS = self.gx["G"] - 150  # the 3rd floor slab's built east part starts at its step at G
        self.cfg = json.loads(model_file("architecture.json").read_text()) if model_file("architecture.json").exists() else {}
        self.idx = {lv.key: lv.idx for lv in b.levels}
        self.front_bays = [(a, c, self.gx[a], self.gx[c]) for a, c in
                           [("C", "D"), ("D", "F"), ("F", "G"), ("G", "H"), ("H", "K"), ("K", "L"), ("L", "M"), ("M", "N")]]
        self.core_bays = {"D-F", "H-K"}
        self.col_x = [self.gx[k] for k in ("C", "D", "F", "G", "H", "K", "L", "M", "N")]

    def tslab(self, lv):
        return max(z["t"] for z in (lv.spec or {}).get("zones", [{"t": 200}])) if lv is not None and lv.outline is not None else 200

    def above(self, lv):
        return self.levels[lv.idx + 1] if lv.idx + 1 < len(self.levels) else None

    def free_zone(self, lv):
        """The part of this level's slab not yet poured, or None: B-G from the 3rd floor slab up, G-N from the
        4th up (the front past grid 7, and the B-C end west of the C column line), and the roof."""
        west = lv.idx > self.idx["2"]
        east = lv.idx > self.idx["3"]
        parts = []
        if west:
            parts += [sbox(-1e5, self.Y7, self.XS, 1e5), sbox(-1e5, -1e5, self.gx["C"] - 300, self.Y7)]
        if east:
            parts.append(sbox(self.XS, self.Y7, 1e5, 1e5))
        return unary_union(parts) if parts else None

    def bay_of(self, x):
        for a, c, xa, xc in self.front_bays:
            if xa - 1 <= x <= xc + 1:
                return f"{a}-{c}"
        return None

    def open_areas(self, lv):
        """model/architecture.json's open areas on this floor (the 7th floor's roof terrace between the penthouses)."""
        gx, gy = F.grid_ref(self.b.grid_lookup(lv, "x"), self.b.grid_lookup(lv, "y"))
        out = []
        for oa in self.cfg.get("open_areas", []):
            if oa.get("floor") != lv.key:
                continue

            def at(ids, g, i, inf):
                v = ids[i]
                return inf if v is None else g.get(v, inf)

            out.append(sbox(at(oa["x"], gx, 0, -1e7), at(oa["y"], gy, 0, -1e7), at(oa["x"], gx, 1, 1e7), at(oa["y"], gy, 1, 1e7)))
        return unary_union(out) if out else None


# --------------------------------------------------------------------------------------------------- slab edges
class Profile:
    """A front edge's depth past grid 7 along x, straight between (x, depth) points; the same x twice makes a
    step. Constant past either end."""

    def __init__(self, pts):
        self.pts = pts

    def __call__(self, x):
        p = self.pts
        if x <= p[0][0]:
            return p[0][1]
        for (xa, da), (xb, db) in zip(p[:-1], p[1:]):
            if xa <= x <= xb:
                return da if xb - xa < 1e-6 else da + (db - da) * (x - xa) / (xb - xa)
        return p[-1][1]

    def points(self, x0, x1):
        return [(x0, self(x0))] + [(x, d) for x, d in self.pts if x0 < x < x1] + [(x1, self(x1))]


def design_outline(site, lv, front, c_edge, b_edge=-750.0, bc_front=None):
    """This level's slab: as built where it is poured; where not, the body behind grid 7 as built, the front
    from c_edge to the N end at grid 7 + front(x), and the B-C end out to b_edge (x) and bc_front (y)."""
    S0 = lv.outline
    Z = site.free_zone(lv)
    if S0 is None or Z is None:
        return S0
    Y7, gx = site.Y7, site.gx
    xs_front = [x for x, y in S0.exterior.coords if y > Y7 + 1]
    if not xs_front:
        return S0
    x0 = c_edge if (c_edge is not None and min(xs_front) < gx["C"]) else min(xs_front)
    x1 = max(xs_front)
    if hasattr(front, "points"):
        prof = front.points(x0, x1)
    else:
        n = max(2, int((x1 - x0) // 400) + 1)
        prof = [(x, front(x)) for x in (x0 + (x1 - x0) * k / n for k in range(n + 1))]
    band = Polygon([(x0, Y7 - 1)] + [(x, Y7 + d) for x, d in prof] + [(x1, Y7 - 1)])
    parts = [band]
    if any(x < gx["C"] - 300 for x, _ in S0.exterior.coords):
        # the B-C end (the pool end): from the back as built out to b_edge, and to bc_front over the pool
        y_back = min(y for x, y in S0.exterior.coords if x < gx["C"] - 300)
        yb = bc_front if bc_front is not None else max(y for x, y in S0.exterior.coords if x < gx["C"] - 300 and y < Y7)
        parts.append(sbox(b_edge, y_back, gx["C"] + 1, yb))
        parts.append(sbox(x0, yb - 1, gx["C"] + 1, Y7))  # the strip west of the C columns, in front of the pool
    D = unary_union(parts)
    S = unary_union([S0.difference(Z), D.intersection(Z)]).buffer(0)
    S = max(polys(S), key=lambda p: p.area) if S.geom_type != "Polygon" else S
    return Polygon(S.exterior).simplify(0.5)


def wave_front(site, lv):
    """The wave's depth past grid 7 at x for this level: shifted along a fifth of a wavelength a floor, growing to
    its full swing over the first floors that are free."""
    first = site.idx["3"]
    k = lv.idx - first
    amp = WAVE["amp"][min(k, len(WAVE["amp"]) - 1)]
    ph = k * WAVE["shift"]
    x_ref = site.gx["C"]
    return lambda x: WAVE["mid"] + amp * math.sin(2 * math.pi * (x - x_ref) / WAVE["length"] + ph)


def crystal_front(site, lv):
    """The crystal's folds: a point in the middle of every bay on one floor, over the columns on the next."""
    k = lv.idx - site.idx["3"]
    lo, hi = CRYSTAL["lo"], CRYSTAL["hi"]
    pts = []
    for a, c, xa, xc in site.front_bays:
        xm = (xa + xc) / 2
        for x, d in ([(xa, lo), (xm, hi), (xc, lo)] if k % 2 == 0 else [(xa, hi), (xm, lo), (xc, hi)]):
            if not (pts and abs(pts[-1][0] - x) < 1 and abs(pts[-1][1] - d) < 1):
                pts.append((x, d))
    return Profile(pts)


def forest_front(site, lv):
    """The forest's checkerboard: each bay deep or shallow, swapping floor by floor."""
    k = lv.idx - site.idx["3"]
    pts = []
    for i, (a, c, xa, xc) in enumerate(site.front_bays):
        d = FOREST["deep"] if (i + k) % 2 == 0 else FOREST["shallow"]
        pts += [(xa, d), (xc, d)]
    return Profile(pts)


def option_outlines(site, key):
    """{level key: slab outline} for an option: as built for option 1; the others change what isn't poured."""
    out = {}
    for lv in site.levels:
        if lv.outline is None:
            continue
        if key == "o1" or site.free_zone(lv) is None:
            out[lv.key] = lv.outline
            continue
        is_roof = lv.idx == len(site.levels) - 1
        if key == "o2":
            out[lv.key] = design_outline(site, lv, lambda x: FRONT_O2, None if is_roof else site.gx["C"] - 1000.0,
                                         b_edge=-750.0, bc_front=site.gy["5"] + 1000.0)
        else:
            front = {"o3": wave_front, "o4": crystal_front, "o5": forest_front}[key](site, lv)
            out[lv.key] = design_outline(site, lv, front, None if is_roof else site.gx["C"] - 800.0,
                                         b_edge=-750.0, bc_front=site.gy["5"] + 1000.0)
    return out


def beams_for(site, lv, S, beams):
    """The level's beams for a design: cantilever beams on the grid lines run to the new edge, the old front's
    edge beams (rows 7a, 7b) left out where the slab is new. The analysis' figures are for the as-built beams."""
    Z = site.free_zone(lv)
    if Z is None:
        return None
    Y7 = site.Y7
    out = []
    for bm in beams:
        (ax, ay), (bx, by) = bm["a"], bm["b_"]
        lab = bm.get("label", "")
        mid = Point((ax + bx) * 500, (ay + by) * 500)
        if (lab.startswith("row 7a") or lab.startswith("row 7b")) and Z.contains(mid):
            continue
        if lab.startswith("line ") and abs(ax - bx) < 0.01 and max(ay, by) * 1000 > Y7 + 50 and Z.contains(Point(ax * 1000, Y7 + 100)):
            ye = front_y(S, ax * 1000, Y7)
            end = (ye - 150) / 1000 if ye is not None and ye - Y7 > 400 else Y7 / 1000
            nb = dict(bm)
            nb["b_"] = [bx, r(end)] if by >= ay else nb["b_"]
            nb["a"] = [ax, r(end)] if ay > by else nb["a"]
            nb["design"] = True
            out.append(nb)
            continue
        out.append(bm)
    if lv.outline is not None and Z is not None:
        # an edge beam along a straight new front ties the cantilevers (option 2)
        pass
    return out


# --------------------------------------------------------------------------------------------------- envelopes
def asbuilt_enclosures(site):
    """The as-built skin's enclosure on every floor (facade.floor_skin: the architect's window lines on today's
    slab edges), and the as-built model's own (not yet cut to the slab above)."""
    from pathlib import Path

    awp = Path(__file__).resolve().parents[1] / "model" / "arch_windows.json"
    aw = json.loads(awp.read_text())["windows"] if awp.exists() else []
    roof = site.levels[-1]
    out = {}
    for lv in site.levels[:-1]:
        if lv.outline is None or lv.idx < 2:
            continue
        nxt = site.above(lv)
        sk = F.floor_skin(site.b, lv, nxt, roof, [w for w in aw if lv.key in w["floors"]], None, site.cfg)
        out[lv.key] = sk["enclosure"]
    return out


def envelopes(site, key, S, asbuilt_E):
    """{level: enclosure}: where the rooms are, floors 2 to 7. Always under the slab above."""
    Y7 = site.Y7
    out = {}
    for lv in site.levels[:-1]:
        if lv.outline is None or lv.idx < 2:
            continue
        nxt = site.above(lv)
        Sl, Su = S[lv.key], S.get(nxt.key)
        cover = Sl.intersection(Su) if Su is not None else Sl
        oa = site.open_areas(lv)
        if oa is not None:
            cover = cover.difference(oa)
        if key == "o1":
            out[lv.key] = tidy(asbuilt_E[lv.key].intersection(cover))
            continue
        top = lv.idx == len(site.levels) - 2
        zones = []
        for bay, (a, c, xa, xc) in zip([f"{a}-{c}" for a, c, _, _ in site.front_bays], site.front_bays):
            if key == "o2":
                want = bay in ("C-D", "G-H", "L-M") or (top and bay not in site.core_bays)
            else:
                want = key == "o3"  # 4 and 5: the rooms run out to the slab above (faceted glass; under the trays)
            if not want:
                continue
            # the balcony's depth if the glass steps back to GLASS_GAP past grid 7: the cover's front, bay average
            fys = [front_y(cover, xa + (xc - xa) * f, Y7 - 500) for f in (0.15, 0.3, 0.5, 0.7, 0.85)]
            fys = [y for y in fys if y is not None]
            if not fys or sum(fys) / len(fys) - (Y7 + GLASS_GAP) < LOGGIA_MIN:
                continue
            x_lo = xa - 1e4 if a == "C" else xa + (150 if key == "o2" else 0)
            x_hi = xc + 1e4 if c == "N" else xc - (150 if key == "o2" else 0)
            zones.append(sbox(x_lo, Y7 + GLASS_GAP, x_hi, Y7 + 1e4))
            if key == "o2" and a == "C":
                # the balcony wraps round the corner, over the pool
                zones.append(sbox(-1e4, site.gy["5"] + 1000 + 1, site.gx["C"] + 300, Y7 + 1e4))
        E = cover.difference(unary_union(zones)) if zones else cover
        out[lv.key] = tidy(E)
    return out


# --------------------------------------------------------------------------------------------------- the skin
def stretches(e, S, Z_open):
    """An enclosure edge cut where the slab in front of it starts or stops: [(lo, hi, open)], open when there is
    slab (a balcony or terrace) in front."""
    lo0, hi0 = e["s0"], e["s1"]
    probe = 300.0
    if e["dir"] == "h":
        y = e["c"] + probe * e["f"]
        line = LineString([(lo0, y), (hi0, y)])
        k = 0
    else:
        x = e["c"] + probe * e["f"]
        line = LineString([(x, lo0), (x, hi0)])
        k = 1
    inside = line.intersection(S)
    if Z_open is not None:
        inside = inside.difference(Z_open)
    cuts = []
    for g in getattr(inside, "geoms", [inside]):
        if g.is_empty or g.length < 200:
            continue
        cs = list(g.coords)
        cuts.append((min(cs[0][k], cs[-1][k]), max(cs[0][k], cs[-1][k])))
    cuts.sort()
    out, pos = [], lo0
    for a, b in cuts:
        if a - pos > 200:
            out.append((pos, a, False))
        out.append((max(a, pos), b, True))
        pos = b
    if hi0 - pos > 200:
        out.append((pos, hi0, False))
    # merge tiny bits into their neighbours
    merged = []
    for s in out:
        if merged and (s[1] - s[0] < 400 or s[2] == merged[-1][2]):
            merged[-1] = (merged[-1][0], s[1], merged[-1][2] if s[1] - s[0] < 400 else s[2])
        else:
            merged.append(s)
    return merged


def face_of(site, e, lo, hi):
    if e["dir"] == "h":
        return "front" if e["f"] > 0 else "back"
    # a side of a box sticking out past grid 7 is its return; the building's ends face south (B) and north (N)
    if lo >= site.Y7 - 100:
        return "return"
    return "north" if e["f"] > 0 else "south"


class Skin:
    """Lays one option's walls and windows on its enclosures, by its style's rules."""

    def __init__(self, site, out, style):
        self.site, self.o, self.st = site, out, style

    def seg(self, e, a, b, off):
        return F._seg(e, a, b, off)

    def solid(self, L, e, a, b, z0, z1, kind, ext0=0.0, ext1=0.0):
        p0, p1 = self.seg(e, a - ext0, b + ext1, -WALL_T / 2)
        self.o.wall(L, kind, p0, p1, z0, z1, WALL_T)

    def opening(self, L, e, a, b, z0, z1, sill, head, kind, wkind="sliding", panes=None, inner=True, fr=None):
        """A window a..b in a wall of `kind`: wall under the sill and over the head."""
        if sill > 0:
            self.solid(L, e, a, b, z0, z0 + sill, kind)
        top = min(z0 + head, z1)
        if z1 - top > 20:
            self.solid(L, e, a, b, top, z1, kind)
        p0, p1 = self.seg(e, a, b, 0)
        n = (0, e["f"]) if e["dir"] == "h" else (e["f"], 0)
        w = b - a
        self.o.window(L, p0, p1, n, z0 + sill, top, wkind, panes or max(1, round(w / 1200)), inner, fr)

    def fin(self, L, e, s, z0, z1, depth, kind, t=50.0):
        p0, _ = self.seg(e, s, s, 0)
        nx, ny = (0, e["f"]) if e["dir"] == "h" else (e["f"], 0)
        self.o.wall(L, kind, (p0[0] + nx * 10, p0[1] + ny * 10), (p0[0] + nx * depth, p0[1] + ny * depth), z0, z1, t)

    def ledge(self, L, e, a, b, z, depth, kind, h=100.0):
        """A flat sunshade off the wall face (an eyebrow over a window)."""
        if e["dir"] == "h":
            y0, y1 = sorted((e["c"], e["c"] + e["f"] * depth))
            self.o.hbox(L, kind, a, y0, b, y1, z, z + h)
        else:
            x0, x1 = sorted((e["c"], e["c"] + e["f"] * depth))
            self.o.hbox(L, kind, x0, a, x1, b, z, z + h)

    def floor(self, lv, S, Env, z0, z1):
        """Every enclosure edge of one floor, cut into stretches with or without slab in front."""
        L = lv.key
        Z_open = None
        for e in F.edges(Env):
            if e["dir"] == "d":
                if hasattr(self.st, "slant") and self.st.slant(self, L, e, z0, z1):
                    continue
                (xa, ya), (xb, yb) = e["p"], e["q"]
                nx, ny = e["n"]
                o = WALL_T / 2
                self.o.wall(L, self.st.base, (xa - nx * o, ya - ny * o), (xb - nx * o, yb - ny * o), z0, z1, WALL_T)
                continue
            parts = stretches(e, S, Z_open)
            for i, (lo, hi, opn) in enumerate(parts):
                ext0 = WALL_T / 2 if i == 0 else 0.0
                ext1 = WALL_T / 2 if i == len(parts) - 1 else 0.0
                face = face_of(self.site, e, lo, hi)
                self.st.stretch(self, L, e, lo, hi, opn, face, z0, z1, ext0, ext1)


# --------------------------------------------------------------------------------------------------- styles
def modules(lo, hi, end, target):
    """Split lo..hi less `end` at each end into n equal modules about `target` long: [(a, b)]."""
    a0, b0 = lo + end, hi - end
    if b0 - a0 < 600:
        return []
    n = max(1, round((b0 - a0) / target))
    w = (b0 - a0) / n
    return [(a0 + w * k, a0 + w * (k + 1)) for k in range(n)]


class WarmModern:
    """Option 1: pale stone boxes, glass behind timber fins on the west front, timber in the balconies, bronze."""
    key, base = "o1", "facade"

    def stretch(self, sk, L, e, lo, hi, opn, face, z0, z1, ext0, ext1):
        n = hi - lo
        if face == "front" and not opn:
            # a box face on the slab edge: stone piers, full-height glass between, timber fins in front
            if n < 1400:
                return sk.solid(L, e, lo, hi, z0, z1, "clad", ext0, ext1)
            pier = 450.0
            sk.solid(L, e, lo, lo + pier, z0, z1, "clad", ext0, 0)
            sk.solid(L, e, hi - pier, hi, z0, z1, "clad", 0, ext1)
            mods = modules(lo, hi, pier, 1800.0)
            for k, (a, b) in enumerate(mods):
                if k > 0:
                    sk.solid(L, e, a - 75, a + 75, z0, z1, "clad")
                    a += 75
                if k < len(mods) - 1:
                    b -= 75
                sk.opening(L, e, a, b, z0, z1, 450.0, z1 - z0 - 250.0, "clad", "sliding", max(2, round((b - a) / 900)))
            m = int((n - 2 * pier) // 900)
            for k in range(1, m):
                sk.fin(L, e, lo + pier + (n - 2 * pier) * k / m, z0, z1, 320.0, "timber")
        elif face == "front" and opn:
            # the back of a balcony: sliding doors floor to ceiling, timber at the ends
            if n < 1400:
                return sk.solid(L, e, lo, hi, z0, z1, "timber", ext0, ext1)
            end = 350.0
            sk.solid(L, e, lo, lo + end, z0, z1, "timber", ext0, 0)
            sk.solid(L, e, hi - end, hi, z0, z1, "timber", 0, ext1)
            for k, (a, b) in enumerate(modules(lo, hi, end, 3200.0)):
                if k > 0:
                    sk.solid(L, e, a - 60, a + 60, z0, z1, "timber")
                    a += 60
                sk.opening(L, e, a, b, z0, z1, 0.0, z1 - z0 - 60.0, "timber", "slider", max(2, round((b - a) / 1000)))
        elif face == "return":
            sk.solid(L, e, lo, hi, z0, z1, "clad" if not opn else "timber", ext0, ext1)
        elif face == "back":
            sk.solid(L, e, lo, lo + 300, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 300, hi, z0, z1, "facade", 0, ext1)
            pos = lo + 300
            for a, b in modules(lo, hi, 300, 3300.0):
                m = (a + b) / 2
                w = min(1800.0, b - a - 600)
                if w < 600:
                    sk.solid(L, e, a, b, z0, z1, "facade")
                    continue
                sk.solid(L, e, a, m - w / 2, z0, z1, "facade")
                sk.solid(L, e, m + w / 2, b, z0, z1, "facade")
                sk.opening(L, e, m - w / 2, m + w / 2, z0, z1, 900.0, 2350.0, "facade", "sliding", 2)
                sk.ledge(L, e, m - w / 2 - 150, m + w / 2 + 150, z0 + 2350.0, 450.0, "clad")
                pos = b
        else:
            # the ends: stone with tall narrow windows
            mods = modules(lo, hi, 400, 2600.0)
            if not mods:
                return sk.solid(L, e, lo, hi, z0, z1, "clad", ext0, ext1)
            sk.solid(L, e, lo, lo + 400, z0, z1, "clad", ext0, 0)
            sk.solid(L, e, hi - 400, hi, z0, z1, "clad", 0, ext1)
            for a, b in mods:
                m = (a + b) / 2
                sk.solid(L, e, a, m - 350, z0, z1, "clad")
                sk.solid(L, e, m + 350, b, z0, z1, "clad")
                sk.opening(L, e, m - 350, m + 350, z0, z1, 300.0, z1 - z0 - 300.0, "clad", "sliding", 1)


class DeepSlab:
    """Option 2: crisp white, grey stone boxes with deep white picture frames, dark stone over the cores, timber
    loggias, black frames."""
    key, base = "o2", "facade"

    def __init__(self, site):
        self.site = site

    def stretch(self, sk, L, e, lo, hi, opn, face, z0, z1, ext0, ext1):
        n = hi - lo
        mid = (lo + hi) / 2
        if face == "front" and not opn:
            bay = self.site.bay_of(mid) if e["dir"] == "h" else None
            if bay in self.site.core_bays:
                # the cores: dark stone, one tall slot of glass
                w = min(1000.0, n - 800)
                if w < 500:
                    return sk.solid(L, e, lo, hi, z0, z1, "clad2", ext0, ext1)
                sk.solid(L, e, lo, mid - w / 2, z0, z1, "clad2", ext0, 0)
                sk.solid(L, e, mid + w / 2, hi, z0, z1, "clad2", 0, ext1)
                return sk.opening(L, e, mid - w / 2, mid + w / 2, z0, z1, 0.0, z1 - z0 - 80.0, "clad2", "sliding", 1)
            if n < 1600:
                return sk.solid(L, e, lo, hi, z0, z1, "clad", ext0, ext1)
            # a box: grey stone round one wide window in a deep white frame
            end = 650.0
            sk.solid(L, e, lo, lo + end, z0, z1, "clad", ext0, 0)
            sk.solid(L, e, hi - end, hi, z0, z1, "clad", 0, ext1)
            sk.opening(L, e, lo + end, hi - end, z0, z1, 600.0, z1 - z0 - 380.0, "clad", "sliding",
                       max(2, round((n - 2 * end) / 1400)), inner=False, fr=(230.0, 420.0))
        elif face == "front" and opn:
            # the back of a balcony: glass floor to ceiling, timber either side
            if n < 1400:
                return sk.solid(L, e, lo, hi, z0, z1, "timber", ext0, ext1)
            end = 300.0
            sk.solid(L, e, lo, lo + end, z0, z1, "timber", ext0, 0)
            sk.solid(L, e, hi - end, hi, z0, z1, "timber", 0, ext1)
            for k, (a, b) in enumerate(modules(lo, hi, end, 3000.0)):
                if k > 0:
                    sk.solid(L, e, a - 50, a + 50, z0, z1, "timber")
                    a += 50
                sk.opening(L, e, a, b, z0, z1, 0.0, z1 - z0 - 40.0, "timber", "slider", max(2, round((b - a) / 1000)))
        elif face == "return":
            sk.solid(L, e, lo, hi, z0, z1, "clad" if not opn else "facade", ext0, ext1)
        elif opn and face in ("south", "north"):
            # the wrap-round balcony's side: glass doors
            sk.solid(L, e, lo, lo + 300, z0, z1, "timber", ext0, 0)
            sk.solid(L, e, hi - 300, hi, z0, z1, "timber", 0, ext1)
            for a, b in modules(lo, hi, 300, 3000.0):
                sk.opening(L, e, a, b, z0, z1, 0.0, z1 - z0 - 40.0, "timber", "slider", max(2, round((b - a) / 1000)))
        else:
            # back and ends: white, regular windows in shallow white frames
            mods = modules(lo, hi, 350, 3000.0)
            if not mods:
                return sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
            sk.solid(L, e, lo, lo + 350, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 350, hi, z0, z1, "facade", 0, ext1)
            for a, b in mods:
                m = (a + b) / 2
                w = min(1500.0, b - a - 700)
                if w < 600:
                    sk.solid(L, e, a, b, z0, z1, "facade")
                    continue
                sk.solid(L, e, a, m - w / 2, z0, z1, "facade")
                sk.solid(L, e, m + w / 2, b, z0, z1, "facade")
                sk.opening(L, e, m - w / 2, m + w / 2, z0, z1, 900.0, 2400.0, "facade", "sliding", 2, inner=False, fr=(120.0, 160.0))


class Wave:
    """Option 3: white, glass from floor to ceiling behind the waves, living walls on the ends."""
    key, base = "o3", "facade"

    def __init__(self, site):
        self.site = site

    def slant(self, sk, L, e, z0, z1):
        """A piece of the curve facing the street: glass floor to ceiling, a slim post at each joint."""
        (xa, ya), (xb, yb) = e["p"], e["q"]
        nx, ny = e["n"]
        if ny < 0.3 or math.hypot(xb - xa, yb - ya) < 300:
            return False
        o = WALL_T / 2
        sk.o.wall(L, "facade", (xa - nx * o, ya - ny * o), (xb - nx * o, yb - ny * o), z1 - 60, z1, WALL_T)
        room = int(hsh(z0, round((xa + xb) / 2 / 3000.0)) * 1000)
        sk.o.window(L, (xa, ya), (xb, yb), (nx, ny), z0, z1 - 60, "fixed", 1, True, None, 22.0, room)
        return True

    def stretch(self, sk, L, e, lo, hi, opn, face, z0, z1, ext0, ext1):
        n = hi - lo
        if face == "front":
            # piers on the column lines, glass between
            piers = [x for x in self.site.col_x if lo + 300 < x < hi - 300] if e["dir"] == "h" else []
            cuts = [lo] + [p for x in piers for p in (x - 300, x + 300)] + [hi]
            sk.solid(L, e, lo, lo + 200, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 200, hi, z0, z1, "facade", 0, ext1)
            for x in piers:
                sk.solid(L, e, x - 300, x + 300, z0, z1, "facade")
            for k in range(0, len(cuts) - 1, 2):
                a, b = cuts[k] + (200 if k == 0 else 0), cuts[k + 1] - (200 if k + 1 == len(cuts) - 1 else 0)
                if b - a < 600:
                    sk.solid(L, e, a, b, z0, z1, "facade")
                    continue
                sk.opening(L, e, a, b, z0, z1, 0.0, z1 - z0 - 40.0, "facade", "slider", max(2, round((b - a) / 1500)))
        elif face == "return":
            sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
        elif face == "back":
            mods = modules(lo, hi, 400, 5000.0)
            if not mods:
                return sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
            sk.solid(L, e, lo, lo + 400, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 400, hi, z0, z1, "facade", 0, ext1)
            for k, (a, b) in enumerate(mods):
                sk.solid(L, e, a, a + 300, z0, z1, "facade")
                sk.solid(L, e, b - 300, b, z0, z1, "facade")
                sk.opening(L, e, a + 300, b - 300, z0, z1, 900.0, 2300.0, "facade", "sliding", max(2, round((b - a - 600) / 1500)))
        else:
            # the ends: white, a living wall over the solid part, a few windows
            sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
            if n > 1500:
                p0, p1 = sk.seg(e, lo + 150, hi - 150, 90)
                sk.o.wall(L, "green", p0, p1, z0 + 150, z1 - 150, 140)
                q0, q1 = sk.seg(e, lo + 150, hi - 150, 150)
                sk.o.wall(L, "green2", q0, q1, z0 + 400, z1 - 700, 60)


class Crystal:
    """Option 4: white, faceted glass in champagne frames along the folds, gold edges; the back and ends with narrow
    windows stepping along a module a floor."""
    key, base = "o4", "facade"

    def __init__(self, site):
        self.site = site

    def slant(self, sk, L, e, z0, z1):
        """A facet of the fold facing the street: glass from floor to ceiling."""
        (xa, ya), (xb, yb) = e["p"], e["q"]
        nx, ny = e["n"]
        n = math.hypot(xb - xa, yb - ya)
        if ny < 0.3 or n < 300:
            return False
        o = WALL_T / 2
        sk.o.wall(L, "facade", (xa - nx * o, ya - ny * o), (xb - nx * o, yb - ny * o), z1 - 80, z1, WALL_T)
        sk.o.window(L, (xa, ya), (xb, yb), (nx, ny), z0, z1 - 80, "fixed", max(1, round(n / 1100)), True, None, 40.0)
        return True

    def stretch(self, sk, L, e, lo, hi, opn, face, z0, z1, ext0, ext1):
        n = hi - lo
        if face == "front":
            if n < 700:
                return sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
            sk.solid(L, e, lo, lo + 150, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 150, hi, z0, z1, "facade", 0, ext1)
            sk.opening(L, e, lo + 150, hi - 150, z0, z1, 0.0, z1 - z0 - 80.0, "facade", "slider" if opn else "fixed",
                       max(1, round((n - 300) / 1100)))
        elif face == "return":
            sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
        else:
            # narrow windows that step along a module on each floor: the facets' diagonals carried round
            mods = modules(lo, hi, 400, 2400.0)
            if not mods:
                return sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
            sk.solid(L, e, lo, lo + 400, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 400, hi, z0, z1, "facade", 0, ext1)
            step = self.site.idx.get(L, 0)
            for j, (a, b) in enumerate(mods):
                w = min(900.0, b - a - 600)
                if w < 400:
                    sk.solid(L, e, a, b, z0, z1, "facade")
                    continue
                m = a + 300 + w / 2 + (b - a - 600 - w) * (((j + step) % 3) / 2.0)
                sk.solid(L, e, a, m - w / 2, z0, z1, "facade")
                sk.solid(L, e, m + w / 2, b, z0, z1, "facade")
                sk.opening(L, e, m - w / 2, m + w / 2, z0, z1, 600.0, 2500.0, "facade", "sliding", 1, inner=False, fr=(60.0, 120.0))


class Forest:
    """Option 5: glass from floor to ceiling between dark stone piers under the trays; timber on the ends."""
    key, base = "o5", "facade"

    def __init__(self, site):
        self.site = site

    def stretch(self, sk, L, e, lo, hi, opn, face, z0, z1, ext0, ext1):
        n = hi - lo
        if face == "front":
            piers = [x for x in self.site.col_x if lo + 250 < x < hi - 250] if e["dir"] == "h" else []
            cuts = [lo] + [q for x in piers for q in (x - 250, x + 250)] + [hi]
            sk.solid(L, e, lo, lo + 250, z0, z1, "clad2", ext0, 0)
            sk.solid(L, e, hi - 250, hi, z0, z1, "clad2", 0, ext1)
            for x in piers:
                sk.solid(L, e, x - 250, x + 250, z0, z1, "clad2")
            for k in range(0, len(cuts) - 1, 2):
                a, b = cuts[k] + (250 if k == 0 else 0), cuts[k + 1] - (250 if k + 1 == len(cuts) - 1 else 0)
                if b - a < 600:
                    sk.solid(L, e, a, b, z0, z1, "clad2")
                    continue
                sk.opening(L, e, a, b, z0, z1, 0.0, z1 - z0 - 60.0, "clad2", "slider" if opn else "fixed",
                           max(2, round((b - a) / 1400)))
        elif face == "return":
            sk.solid(L, e, lo, hi, z0, z1, "clad2", ext0, ext1)
        elif face == "back":
            mods = modules(lo, hi, 350, 3000.0)
            if not mods:
                return sk.solid(L, e, lo, hi, z0, z1, "facade", ext0, ext1)
            sk.solid(L, e, lo, lo + 350, z0, z1, "facade", ext0, 0)
            sk.solid(L, e, hi - 350, hi, z0, z1, "facade", 0, ext1)
            for a, b in mods:
                m = (a + b) / 2
                w = min(1500.0, b - a - 700)
                if w < 600:
                    sk.solid(L, e, a, b, z0, z1, "facade")
                    continue
                sk.solid(L, e, a, m - w / 2, z0, z1, "facade")
                sk.solid(L, e, m + w / 2, b, z0, z1, "facade")
                sk.opening(L, e, m - w / 2, m + w / 2, z0, z1, 900.0, 2400.0, "facade", "sliding", 2)
        else:
            # the ends: timber, tall windows
            mods = modules(lo, hi, 400, 3000.0)
            if not mods:
                return sk.solid(L, e, lo, hi, z0, z1, "timber", ext0, ext1)
            sk.solid(L, e, lo, lo + 400, z0, z1, "timber", ext0, 0)
            sk.solid(L, e, hi - 400, hi, z0, z1, "timber", 0, ext1)
            for a, b in mods:
                m = (a + b) / 2
                w = min(1100.0, b - a - 800)
                if w < 500:
                    sk.solid(L, e, a, b, z0, z1, "timber")
                    continue
                sk.solid(L, e, a, m - w / 2, z0, z1, "timber")
                sk.solid(L, e, m + w / 2, b, z0, z1, "timber")
                sk.opening(L, e, m - w / 2, m + w / 2, z0, z1, 450.0, z1 - z0 - 300.0, "timber", "sliding", 1)


# --------------------------------------------------------------------------------------------------- edges
def ring_segments(S):
    """Each straight piece of a slab's outline with the unit normal pointing out of the slab."""
    out = []
    for p in polys(S):
        from shapely.geometry.polygon import orient

        p = orient(p, 1.0)
        cs = list(p.exterior.coords)
        for (xa, ya), (xb, yb) in zip(cs[:-1], cs[1:]):
            L = math.hypot(xb - xa, yb - ya)
            if L < 1:
                continue
            out.append(((xa, ya), (xb, yb), ((yb - ya) / L, -(xb - xa) / L), L))
    return out


def bands(o, level, S, z, t, drop, proud=40.0, kind="fascia", thick=80.0):
    """A band round the slab edge, `drop` below the soffit (the floor line), standing `proud` off the edge."""
    for (a, b, n, L) in ring_segments(S):
        o.wall(level, kind, (a[0] + n[0] * proud, a[1] + n[1] * proud), (b[0] + n[0] * proud, b[1] + n[1] * proud),
               z - t - drop, z + 30, thick)


def open_edges(S, Env):
    """The pieces of the slab's edge with no wall on them (balcony and terrace edges): [(a, b, n_out, L)]."""
    line = S.exterior
    keep = line.difference(Env.boundary.buffer(80)) if Env is not None and not Env.is_empty else line
    out = []
    for g in getattr(keep, "geoms", [keep]):
        if g.is_empty or g.geom_type != "LineString":
            continue
        cs = list(g.coords)
        for (xa, ya), (xb, yb) in zip(cs[:-1], cs[1:]):
            L = math.hypot(xb - xa, yb - ya)
            if L < 60:
                continue
            nx, ny = (yb - ya) / L, -(xb - xa) / L
            mx, my = (xa + xb) / 2, (ya + yb) / 2
            if S.contains(Point(mx + nx * 50, my + ny * 50)):
                nx, ny = -nx, -ny
            out.append(((xa, ya), (xb, yb), (nx, ny), L))
    return out


def glass_guard(o, level, a, b, n, z, inset=60.0, h=1100.0):
    o.wall(level, "balustrade", (a[0] - n[0] * inset, a[1] - n[1] * inset), (b[0] - n[0] * inset, b[1] - n[1] * inset), z, z + h, 30)


def edge_lights(Su, region, inset=450.0, step=1600.0):
    """Downlights in the soffit of slab Su over `region` (its open part): a row `inset` in from Su's edge,
    one every `step` along it, curves and all."""
    pts = []
    keep = region.buffer(-200)
    if keep.is_empty:
        return pts
    for p in polys(Su.buffer(-inset)):
        ring = p.exterior
        n = max(1, int(ring.length // step))
        for k in range(n):
            q = ring.interpolate(k * ring.length / n)
            if keep.contains(q):
                pts.append((q.x, q.y))
    return pts


def soffits(o, level, region, z, kind="timber"):
    for x0, y0, x1, y1 in rects(region):
        if x1 - x0 < 300 or y1 - y0 < 300:
            continue
        o.hbox(level, kind, x0 + 20, y0 + 20, x1 - 20, y1 - 20, z - 30, z)


# --------------------------------------------------------------------------------------------------- an option
def build_option(site, key, asbuilt_E, beams_by_level):
    S = option_outlines(site, key)
    Env = envelopes(site, key, S, asbuilt_E)
    o = Out()
    style = {"o1": WarmModern(), "o2": DeepSlab(site), "o3": Wave(site), "o4": Crystal(site), "o5": Forest(site)}[key]
    sk = Skin(site, o, style)
    roof = site.levels[-1]
    figures = dict(floors=[])
    for lv in site.levels[:-1]:
        if lv.outline is None or lv.idx < 2:
            continue
        nxt = site.above(lv)
        Sl, Su = S[lv.key], S.get(nxt.key)
        E = Env[lv.key]
        z0 = lv.z
        z1 = nxt.z - site.tslab(nxt)
        sk.floor(lv, Sl, E, z0, z1)
        # the open slab edges: guards, planters
        for (a, b, n, L) in open_edges(Sl, E):
            nin = (-n[0], -n[1])
            covered = Su is not None and Su.buffer(-150).contains(Point((a[0] + b[0]) / 2 - n[0] * 200, (a[1] + b[1]) / 2 - n[1] * 200))
            if key in ("o3", "o5"):
                # a planter on the edge, plants spilling over, the glass guard behind it
                o.planter(lv.key, a, b, nin, z0, 420.0, 480.0, 0.0, "planter", bloom=0.3 if key == "o3" else 0.12,
                          tall=700.0 if key == "o3" else 950.0)
                glass_guard(o, lv.key, a, b, n, z0, inset=480.0)
            elif key == "o4":
                glass_guard(o, lv.key, a, b, n, z0, inset=40.0)
            else:
                glass_guard(o, lv.key, a, b, n, z0)
                if not covered and L > 900:
                    o.planter(lv.key, a, b, nin, z0, 420.0, 450.0, 120.0, "planter", bloom=0.2 if key == "o1" else 0.0)
        # downlights in the soffits over balconies; timber soffits in options 1 and 2
        if Su is not None:
            zs = nxt.z - site.tslab(nxt) - 10
            if key in ("o3", "o4", "o5"):
                # the forest's trays hang out over the glass of the floor below: lights under them too
                under = (Su if key == "o5" else Su.intersection(Sl)).difference(E.buffer(WALL_T + 150, join_style=MITRE))
                for x, y in edge_lights(Su, under, 450.0, 1600.0):
                    o.light(lv.key, x, y, zs - 20)
            else:
                for x, y, _ in F.downlights(Su, E, zs, inset=380.0):
                    if Sl.contains(Point(x, y)):
                        o.light(lv.key, x, y, zs - 20)
            if key in ("o1", "o2", "o5"):
                over = (Su if key == "o5" else Su.intersection(Sl)).difference(E.buffer(WALL_T / 2, join_style=MITRE))
                soffits(o, lv.key, tidy(over, 60, 0.4e6), zs + 10 - 0.0, "timber")
        if key == "o5":
            # a tree in a big planter on every terrace open to the sky (two storeys of air over it)
            terr = Sl.difference(E.buffer(WALL_T + 100, join_style=MITRE))
            if Su is not None:
                terr = terr.difference(Su.buffer(300, join_style=MITRE))
            for p in polys(terr):
                x0, y0, x1, y1 = p.bounds
                if p.area < 3e6 or y1 - y0 < 1800:
                    continue
                inner = p.buffer(-550)
                m = max(1, round((x1 - x0) / 3200))
                for j in range(m):
                    x, y = x0 + (x1 - x0) * (j + 0.5) / m, (y0 + y1) / 2 + 100
                    if inner.is_empty or not inner.contains(Point(x, y)):
                        continue
                    o.post(lv.key, "planter", x, y, z0, z0 + 800, 1300)
                    o.tree(lv.key, x, y, z0 + 800, 4600 + 900 * hsh(x, z0))
        figures["floors"].append(dict(level=lv.key, slab=r(Sl.area / 1e6, 1), rooms=r(E.area / 1e6, 1),
                                      outdoor=r(Sl.difference(E).area / 1e6, 1),
                                      covered=r(Sl.difference(E).intersection(Su).area / 1e6, 1) if Su is not None else 0.0))
    # floor bands on every slab from the 2nd floor up (the 1st floor's stay as built)
    for lv in site.levels:
        if lv.outline is None or lv.idx < 2:
            continue
        t = site.tslab(lv)
        if key == "o1":
            bands(o, lv.key, S[lv.key], lv.z, t, 260.0, 45.0, "fascia", 90.0)
        elif key == "o2":
            bands(o, lv.key, S[lv.key], lv.z, t, 60.0, 30.0, "fascia", 60.0)
        elif key == "o4":
            bands(o, lv.key, S[lv.key], lv.z, t, 40.0, 25.0, "metal", 50.0)
        elif key == "o5":
            bands(o, lv.key, S[lv.key], lv.z, t, 320.0, 40.0, "fascia", 120.0)
        else:
            bands(o, lv.key, S[lv.key], lv.z, t, 120.0, 30.0, "fascia", 70.0)
    roof_and_terraces(site, key, o, S, Env)
    ground(site, key, o)
    beams = {}
    for lv in site.levels:
        if lv.outline is None or site.free_zone(lv) is None or key == "o1":
            continue
        bl = beams_for(site, lv, S[lv.key], beams_by_level.get(lv.key, []))
        if bl is not None:
            beams[lv.key] = bl
    slabs = {} if key == "o1" else {k: [[r(x / 1000), r(y / 1000)] for x, y in list(v.exterior.coords)[:-1]]
                                     for k, v in S.items() if site.free_zone(site.by[k]) is not None}
    return dict(S=S, Env=Env, out=o, slabs=slabs, beams=beams, figures=figures)


def roof_and_terraces(site, key, o, S, Env):
    """The roof (parapet, decks, pergolas, planters, palms; the wave's sky pool) and the 7th floor's terraces."""
    roof = site.levels[-1]
    R = S.get(roof.key)
    if R is None:
        return
    zr = roof.z
    seven = site.levels[-2]
    S7, E7 = S.get(seven.key), Env.get(seven.key)
    # 7th floor terraces open to the sky: decks, palms, pergolas
    if S7 is not None and E7 is not None:
        sky = tidy(S7.difference(E7).difference(R), 200, 6e6)
        for p in polys(sky):
            x0, y0, x1, y1 = p.bounds
            inner = p.buffer(-1100)
            if key == "o1":
                for rx in rects(p):
                    o.hbox(seven.key, "deck", rx[0] + 60, rx[1] + 60, rx[2] - 60, rx[3] - 60, seven.z, seven.z + 40)
                for q in polys(inner)[:1]:
                    c = q.representative_point()
                    o.palm(seven.key, c.x, c.y, seven.z, 4200)
                if (x1 - x0) * (y1 - y0) > 25e6 and polys(inner):
                    q = polys(inner)[0].bounds
                    o.pergola(seven.key, q[0], q[1], min(q[2], q[0] + 5000), min(q[3], q[1] + 3600), seven.z)
            elif key == "o2":
                for q in polys(inner)[:1]:
                    c = q.representative_point()
                    o.tree(seven.key, c.x, c.y, seven.z + 600, 4200)
                    o.post(seven.key, "planter", c.x, c.y, seven.z, seven.z + 600, 1400)
            elif key == "o4":
                for rx in rects(p):
                    o.hbox(seven.key, "deck", rx[0] + 60, rx[1] + 60, rx[2] - 60, rx[3] - 60, seven.z, seven.z + 40)
            elif key == "o3":
                for q in polys(inner)[:1]:
                    c = q.representative_point()
                    o.palm(seven.key, c.x, c.y, seven.z, 4800)
                    qb = q.bounds
                    o.tree(seven.key, (qb[0] + c.x) / 2, (qb[1] + c.y) / 2, seven.z + 500, 3600)
                    o.post(seven.key, "planter", (qb[0] + c.x) / 2, (qb[1] + c.y) / 2, seven.z, seven.z + 500, 1300)
    # the roof's edge
    segs = ring_segments(R)
    for (a, b, n, L) in segs:
        nin = (-n[0], -n[1])
        if key == "o1":
            o.wall(roof.key, "clad", (a[0] - n[0] * 75, a[1] - n[1] * 75), (b[0] - n[0] * 75, b[1] - n[1] * 75), zr, zr + 900, 150)
        elif key == "o2":
            o.wall(roof.key, "facade", (a[0] - n[0] * 75, a[1] - n[1] * 75), (b[0] - n[0] * 75, b[1] - n[1] * 75), zr, zr + 250, 150)
            glass_guard(o, roof.key, a, b, n, zr + 250, 100.0, 1000.0)
        elif key == "o4":
            o.wall(roof.key, "facade", (a[0] - n[0] * 75, a[1] - n[1] * 75), (b[0] - n[0] * 75, b[1] - n[1] * 75), zr, zr + 150, 150)
            glass_guard(o, roof.key, a, b, n, zr + 150, 100.0, 1000.0)
        elif key == "o5":
            o.planter(roof.key, a, b, nin, zr, 420.0, 480.0, 0.0, "planter", bloom=0.12, tall=950.0)
            glass_guard(o, roof.key, a, b, n, zr, 480.0)
        else:
            front = n[1] > 0.3
            if front:
                o.planter(roof.key, a, b, nin, zr, 420.0, 480.0, 0.0, "planter", bloom=0.3, tall=700.0)
                glass_guard(o, roof.key, a, b, n, zr, 480.0)
            else:
                o.wall(roof.key, "facade", (a[0] - n[0] * 75, a[1] - n[1] * 75), (b[0] - n[0] * 75, b[1] - n[1] * 75), zr, zr + 400, 150)
                glass_guard(o, roof.key, a, b, n, zr + 400, 100.0, 700.0)
    gx, gy, Y7 = site.gx, site.gy, site.Y7
    if key == "o1":
        # the penthouses' roof terraces: timber decks under pergolas at the front, palms in planters
        for xa, xb in ((gx["C"] + 600, gx["F"] - 300), (gx["H"] + 300, gx["M"] - 600)):
            y0, y1 = Y7 - 4200, Y7 + 700
            o.hbox(roof.key, "deck", xa, y0, xb, y1, zr, zr + 40)
            o.pergola(roof.key, xa + 200, y0 + 200, xb - 200, y1 - 100, zr + 40, 2700.0)
        for x in (gx["D"] - 1500, gx["K"] + 2000, gx["L"] + 2500):
            o.post(roof.key, "planter", x, Y7 - 5200, zr, zr + 600, 1300)
            o.palm(roof.key, x, Y7 - 5200, zr + 300, 4000)
    elif key == "o2":
        # solar panels over the back half; a deck with a pergola at the front
        for x0 in range(int(gx["C"] + 1200), int(gx["M"] - 2400), 2400):
            for y in (gy["3"] + 800, gy["3"] + 3200):
                p = Point(x0 + 1000, y + 1000)
                if R.buffer(-600).contains(p) and not (gx["F"] - 300 < x0 + 1000 < gx["H"] + 300 and y < gy["5"]):
                    o.hbox(roof.key, "pv", x0, y, x0 + 2000, y + 2000, zr + 450, zr + 520)
                    o.post(roof.key, "metal", x0 + 1000, y + 1000, zr, zr + 450, 80)
        xa, xb = gx["D"], gx["K"]
        o.hbox(roof.key, "deck", xa, Y7 - 3000, xb, Y7 + 1500, zr, zr + 40)
        o.pergola(roof.key, xa + 300, Y7 - 2800, xb - 300, Y7 + 900, zr + 40, 2800.0, "facade", 700.0)
        for x in (gx["C"] + 1500, gx["G"], gx["L"] + 1500):
            o.post(roof.key, "planter", x, Y7 - 4000, zr, zr + 600, 1400)
            o.tree(roof.key, x, Y7 - 4000, zr + 600, 3800)
    elif key == "o4":
        # a glass lounge behind a shallow reflecting pool, a deck, palms
        x0, x1 = gx["F"] + 500, gx["H"] - 500
        y0, y1 = gy["4"] + 300, gy["5"] + 1500
        zt = zr + 3000
        o.hbox(roof.key, "deck", gx["D"] + 400, gy["4"] - 600, gx["K"] - 400, Y7 + 300, zr, zr + 60)
        for a, b, nn in (((x0, y1), (x1, y1), (0, 1)), ((x1, y0), (x0, y0), (0, -1)), ((x0, y0), (x0, y1), (-1, 0)),
                         ((x1, y1), (x1, y0), (1, 0))):
            o.window(roof.key, a, b, nn, zr + 60, zt, "fixed", max(1, round(math.hypot(b[0] - a[0], b[1] - a[1]) / 1500)),
                     True, None, 40.0)
        for xx, yy in ((x0, y0), (x1, y0), (x0, y1), (x1, y1)):
            o.post(roof.key, "metal", xx, yy, zr + 60, zt, 120)
        ov = 900.0
        o.hbox(roof.key, "facade", x0 - ov, y0 - ov, x1 + ov, y1 + ov, zt, zt + 220)
        for a, b in (((x0 - ov, y1 + ov), (x1 + ov, y1 + ov)), ((x0 - ov, y0 - ov), (x1 + ov, y0 - ov)),
                     ((x0 - ov, y0 - ov), (x0 - ov, y1 + ov)), ((x1 + ov, y0 - ov), (x1 + ov, y1 + ov))):
            o.wall(roof.key, "metal", a, b, zt - 10, zt + 230, 40)
        for k in range(6):
            o.light(roof.key, x0 + (x1 - x0) * (k + 0.5) / 6, y1 + ov / 2, zt - 20)
            o.light(roof.key, x0 + (x1 - x0) * (k + 0.5) / 6, (y0 + y1) / 2, zt - 20)
        # the reflecting pool in front, 200 mm of water
        py0, py1 = gy["6"], Y7 + 300
        for a, b in (((x0, py0), (x1, py0)), ((x0, py1), (x1, py1)), ((x0, py0), (x0, py1)), ((x1, py0), (x1, py1))):
            o.wall(roof.key, "pool", a, b, zr + 60, zr + 360, 200)
        o.hbox(roof.key, "water", x0 + 100, py0 + 100, x1 - 100, py1 - 100, zr + 200, zr + 300)
        for k in range(4):
            xx = gx["D"] + 1000 + k * 1100
            o.hbox(roof.key, "facade", xx - 350, Y7 - 2600, xx + 350, Y7 - 800, zr + 60, zr + 380)
        for x, y, h in ((gx["C"] + 1800, Y7 - 1500, 5200), (gx["L"] + 2000, Y7 - 1500, 4800), (gx["K"] + 1500, gy["3"] + 1500, 5000),
                        (gx["D"] + 800, gy["3"] + 1500, 4600)):
            if R.contains(Point(x, y)):
                o.post(roof.key, "planter", x, y, zr, zr + 500, 1300)
                o.palm(roof.key, x, y, zr + 300, h)
    elif key == "o5":
        # an orchard: rows of trees in planters, a timber walk down the middle, a pergola over it in the middle
        o.hbox(roof.key, "deck", gx["C"] + 600, gy["5"] - 900, gx["M"] - 600, gy["5"] + 900, zr, zr + 60)
        o.pergola(roof.key, gx["F"] + 300, gy["5"] - 800, gx["H"] - 300, gy["5"] + 800, zr + 60, 2800.0, "timber")
        for x in range(int(gx["C"] + 1800), int(gx["M"] - 1200), 3400):
            for y in (gy["3"] + 1300, gy["6"] + 800):
                if R.buffer(-1000).contains(Point(x, y)):
                    o.post(roof.key, "planter", x, y, zr, zr + 700, 1500)
                    o.tree(roof.key, x, y, zr + 700, 3800 + 900 * hsh(x, y))
    else:
        # a sky pool facing the sunset, a timber deck round it, palms and a garden
        x0, x1 = gx["F"] + 600, gx["H"] - 600
        y0, y1 = gy["5"] + 900, Y7 - 300
        zw = zr + 1300
        o.hbox(roof.key, "deck", gx["D"] + 400, gy["5"] - 600, gx["K"] - 400, Y7 + 900, zr, zr + 60)
        for (a, b) in (((x0, y0), (x1, y0)), ((x0, y0), (x0, y1)), ((x1, y0), (x1, y1))):
            o.wall(roof.key, "pool", a, b, zr + 60, zw + 100, 250)
        o.wall(roof.key, "poolglass", (x0, y1), (x1, y1), zr + 60, zw + 60, 60)
        o.hbox(roof.key, "water", x0 + 125, y0 + 125, x1 - 125, y1 - 30, zw - 80, zw)
        for k in range(5):
            xx = x0 + 1200 + k * (x1 - x0 - 2400) / 4
            o.hbox(roof.key, "facade", xx - 350, y0 - 2300, xx + 350, y0 - 500, zr + 60, zr + 380)
        o.pergola(roof.key, gx["D"] + 600, gy["5"] - 400, gx["F"] + 200, Y7 + 400, zr + 60, 2800.0, "timber")
        for x, y, h in ((gx["D"] + 900, Y7 + 300, 5200), (gx["H"] + 800, Y7 + 400, 4600), (gx["K"] - 900, gy["5"], 5000),
                        (gx["C"] + 1500, Y7 - 1500, 4400), (gx["L"], Y7 - 800, 5200), (gx["M"] - 1200, gy["4"], 4600)):
            if R.contains(Point(x, y)):
                o.post(roof.key, "planter", x, y, zr, zr + 500, 1300)
                o.palm(roof.key, x, y, zr + 300, h)
        for x, y in ((gx["K"] + 2500, Y7 - 2500), (gx["C"] + 2200, gy["4"] + 1500), (gx["L"] + 2500, gy["3"] + 1600)):
            if R.contains(Point(x, y)):
                o.post(roof.key, "planter", x, y, zr, zr + 500, 1600)
                o.tree(roof.key, x, y, zr + 500, 3400)


def ground(site, key, o):
    """The street: the ground floor's front columns dressed (stone, dark stone, white) and planting at the ends."""
    g, one = site.levels[0], site.levels[1]
    z0, z1 = g.z, one.z - 600
    kind = {"o1": "clad", "o2": "clad2", "o3": "facade", "o4": "clad", "o5": "clad2"}[key]
    for c in g.floor["columns"]:
        if not c.get("box"):
            continue
        x0, y0, x1, y1 = c["box"]
        if y0 < site.Y7 - 1000:
            continue
        o.hbox(g.key, kind, x0 - 40, y0 - 40, x1 + 40, y1 + 40, z0, z1)
    S1 = one.outline
    if S1 is None:
        return
    bx0, by0, bx1, by1 = S1.bounds
    spots = [(bx0 - 2500, site.Y7 + 2600), (bx0 - 2500, site.Y7 - 2400), (bx1 + 2400, site.Y7 + 2400), (bx1 + 2400, site.Y7 - 2600)]
    for i, (x, y) in enumerate(spots):
        if key in ("o1", "o4"):
            o.post(g.key, "planter", x, y, z0, z0 + 500, 1500)
            o.palm(g.key, x, y, z0 + 300, (6500 if key == "o1" else 7500) + 700 * (i % 2))
        elif key in ("o2", "o5"):
            o.post(g.key, "planter", x, y, z0, z0 + 450, 1700)
            o.tree(g.key, x, y, z0 + 450, 6000, big=True)
        else:
            o.post(g.key, "planter", x, y, z0, z0 + 500, 1700)
            if i % 2:
                o.tree(g.key, x, y, z0 + 500, 5500, big=True)
            else:
                o.palm(g.key, x, y, z0 + 300, 7000)


# --------------------------------------------------------------------------------------------------- all five
PALETTES = {
    "o1": dict(facade="#f1ece3", fascia="#f8f5ef", surround="#f3ede3", clad="#d9c7a7", clad2="#8a6a4c", timber="#7b4f2e",
               frame="#3a2e25", metal="#3a2e25", planter="#d9ccb6", deck="#a8774c", green="#4f7a35", green2="#6c9944",
               bloom="#c25a86", trunk="#7a5a3c", pool="#f3f1ec", water="#3fb0cc", pv="#243447"),
    "o2": dict(facade="#f8f8f6", fascia="#ffffff", surround="#ffffff", clad="#a8aaa8", clad2="#4f5356", timber="#b27b4a",
               frame="#17191b", metal="#17191b", planter="#e6e4df", deck="#a97b52", green="#467a3a", green2="#5f9446",
               bloom="#c2477a", trunk="#6e5640", pool="#f3f1ec", water="#3fb0cc", pv="#1f2d40"),
    "o3": dict(facade="#f7f6f2", fascia="#ffffff", surround="#ffffff", clad="#e9e6df", clad2="#7c8a83", timber="#9c6a43",
               frame="#2c3134", metal="#2c3134", planter="#f1efe9", deck="#a8774c", green="#3d7a2e", green2="#5e9c3a",
               bloom="#cc5b95", trunk="#6e5640", pool="#ffffff", water="#2fb4d6", pv="#243447"),
    "o4": dict(facade="#f6f6f4", fascia="#ffffff", surround="#ffffff", clad="#e4e1da", clad2="#5d6166", timber="#9c6a43",
               frame="#b39468", metal="#c4a676", planter="#efeeea", deck="#b08a63", green="#3f7a33", green2="#5e9a3e",
               bloom="#c25a86", trunk="#6e5640", pool="#f3f1ec", water="#49c0dc", pv="#243447"),
    "o5": dict(facade="#ece7de", fascia="#d8d1c4", surround="#e9e4da", clad="#cfc6b8", clad2="#4a4540", timber="#8a5a36",
               frame="#25231f", metal="#25231f", planter="#a59c90", deck="#9b7550", green="#2f6b2a", green2="#4f8f34",
               bloom="#e0833c", trunk="#5e4632", pool="#f3f1ec", water="#3fb0cc", pv="#243447"),
}

ABOUT = {
    "o1": dict(
        short="Today's slab edges exactly, with a new outside: pale stone boxes, timber fins, bronze.",
        points=[
            "Every slab edge as your as-built record has it today, including the floors not poured yet.",
            "The rooms and balconies are where the as-built model puts them, except that no room is left without a "
            "slab over it: that strip becomes a planted terrace.",
            "The boxes that jut out are clad in pale travertine-coloured stone, with glass from 450 mm to the ceiling "
            "behind dark timber fins that cut the afternoon sun on the west front.",
            "Balconies are lined in timber with timber soffits and downlights; frames are dark bronze; the floor "
            "bands stay white.",
            "Planters and palms on the terraces; timber pergolas over decks on the penthouses' roof.",
        ],
        kept="All the slab edges as they are today. The two lowest floors keep their walls and windows.",
        engineer=["Nothing changes in the structure."],
    ),
    "o2": dict(
        short="One slab edge for every floor not yet poured: deep balconies in the same bays all the way up.",
        points=[
            "Every slab not poured yet gets the same front edge, 1925 mm past grid 7: as deep as the drawings' own "
            "cantilevers already go, and one set of edge formwork for every floor.",
            "1.7 m deep balconies (room for a table and chairs) in the same bays on every floor: C\u2013D, G\u2013H and "
            "L\u2013M. In the other bays the rooms run out to the edge.",
            "The bays in front of the lifts and stairs (D\u2013F, H\u2013K) are dark stone with one tall window.",
            "A balcony wraps round the corner at C, over the pool; the penthouses sit behind covered terraces.",
            "Crisp white floor bands, grey stone, black frames, timber in the balconies; solar panels on the roof.",
        ],
        kept="Everything poured: the slabs up to the 2nd floor, and the 3rd floor slab from G to N.",
        engineer=["The new edges are within the drawings' 1.9\u20132.0 m cantilevers, but the engineer still has to check "
                  "the slabs and beams for them, floor by floor.",
                  "The corner balcony over the pool hangs 1 m past the C edge."],
    ),
    "o3": dict(
        short="The slabs not yet poured ripple along the front, with planted edges and a sky pool on the roof.",
        points=[
            "Each slab not poured yet curves in and out along the front, the wave shifted along on each floor so the "
            "whole face ripples like water.",
            "Where the wave swings out, the glass stays straight just outside the columns, with a balcony up to "
            "2.4 m deep in front; where it swings in, the room runs out to curved glass.",
            "Planters on every edge, with flowers spilling over, and lights in the curved soffits.",
            "The wave starts gently over the poured floors and swings wider as it rises.",
            "Living green walls on the south end over the pool, and on the north end.",
            "On the roof: a raised pool with a glass side facing the sunset over the street, a timber deck, palms "
            "and a garden.",
        ],
        kept="Everything poured: the slabs up to the 2nd floor, and the 3rd floor slab from G to N.",
        engineer=["The crests reach 2.6 m past grid 7, further than any cantilever on the drawings: those slabs need "
                  "post-tensioning or a deeper slab, designed by the engineer.",
                  "The roof pool is about 1.2 m of water (12 kN/m\u00B2): the roof slab, its beams and the columns under it "
                  "would have to be designed for it, with a lift and stair up to it.",
                  "The planters on the edges are heavy when wet: their weight goes into the cantilever design."],
    ),
    "o4": dict(
        short="The slabs not yet poured fold into sharp points, swapping floor by floor, like a cut crystal.",
        points=[
            "Each slab not poured yet zigzags along the front: on one floor the points stand in the middle of the "
            "bays, on the next over the columns, so the whole front reads like a cut crystal.",
            "Where two floors' folds overlap, the rooms run out to faceted glass from floor to ceiling in slim "
            "champagne frames. The points that reach past the floor above are small pointed balconies with glass "
            "guards.",
            "Gold-coloured edges on every slab catch the low sun; everything else is white.",
            "The back and the ends carry the pattern round: narrow windows that step along on every floor.",
            "On the roof: a glass lounge behind a shallow reflecting pool, a timber deck and palms.",
        ],
        kept="Everything poured: the slabs up to the 2nd floor, and the 3rd floor slab from G to N.",
        engineer=["The points reach 2.6 m past grid 7. The ones over the columns can sit on cantilever beams along the "
                  "grid lines; the ones in the middle of a bay hang 2.6 m out with no beam under them, so those floors "
                  "need post-tensioning, a folded edge beam or a deeper slab, designed by the engineer.",
                  "Faceted glass means more glass, more joints and more cost per square metre than a straight wall.",
                  "The reflecting pool is shallow (about 2 kN/m\u00B2 of water), but the roof still has to be checked for it."],
    ),
    "o5": dict(
        short="Slabs jut out 3 m in a checkerboard, so every balcony is two storeys high with a real tree in it.",
        points=[
            "In each bay, the slab not poured yet either juts out 3 m past grid 7 or stops 0.6 m out, swapping floor by "
            "floor like a checkerboard.",
            "The glass runs straight, 0.6 m past grid 7, on every floor. In front of it, each deep slab is a terrace "
            "2.4 m deep with nothing over it but sky, two storeys up: room for a tree in a big planter.",
            "The deep slabs shade the glass of the floor below, which keeps the afternoon sun off the west front.",
            "Dark stone piers, timber under the slabs and on the ends, and shrubs along every edge.",
            "On the roof: an orchard of trees in planters, with a timber walk and a pergola down the middle.",
        ],
        kept="Everything poured: the slabs up to the 2nd floor, and the 3rd floor slab from G to N.",
        engineer=["The deep slabs cantilever 3 m past grid 7, more than anything on the drawings: cantilever beams on "
                  "the column lines with an edge beam along the front, or post-tensioning, designed by the engineer.",
                  "Each tree planter weighs about 2.5 t with wet soil. The planters, and the wind on the trees, go into "
                  "the slab and beam design; the trees need watering and a gardener."],
    ),
}


def front_range(site, key, S):
    """The front edges past grid 7 on the floors not yet poured: (least, most) in mm."""
    lo, hi = None, None
    for lv in site.levels:
        if lv.outline is None or site.free_zone(lv) is None:
            continue
        Z = site.free_zone(lv)
        for x in range(int(site.gx["C"]) + 100, int(site.gx["N"]), 200):
            if not Z.contains(Point(x, site.Y7 + 100)):
                continue
            y = front_y(S[lv.key], x, site.Y7)
            if y is None:
                continue
            d = y - site.Y7
            lo = d if lo is None else min(lo, d)
            hi = d if hi is None else max(hi, d)
    return lo, hi


def designs(b, viewer_data):
    """designs.json: the three options, each its parts, slab outlines and beams where they differ, palette, about
    and figures, and the as-built's figures to compare with."""
    site = Site(b)
    asbuilt_E = asbuilt_enclosures(site)
    beams_by_level = {}
    for bm in (viewer_data or {}).get("layers", {}).get("structure", {}).get("beams", []):
        beams_by_level.setdefault(bm["level"], []).append(bm)
    S0 = option_outlines(site, "o1")
    # the as-built model's own figures: its enclosure is not cut to the slab above
    ab = dict(floors=[])
    for lv in site.levels[:-1]:
        if lv.key not in asbuilt_E:
            continue
        nxt = site.above(lv)
        Sl, Su = S0[lv.key], S0.get(nxt.key)
        E = asbuilt_E[lv.key]
        ab["floors"].append(dict(level=lv.key, slab=r(Sl.area / 1e6, 1), rooms=r(E.area / 1e6, 1), outdoor=r(Sl.difference(E).area / 1e6, 1),
                                 covered=r(Sl.difference(E).intersection(Su).area / 1e6, 1) if Su is not None else 0.0,
                                 open_rooms=r(E.difference(Su).area / 1e6, 1) if Su is not None else 0.0))
    options = []
    for key in KEYS:
        res = build_option(site, key, asbuilt_E, beams_by_level)
        o = res["out"]
        lo, hi = front_range(site, key, res["S"])
        fl = res["figures"]["floors"]
        figs = dict(rooms=r(sum(f["rooms"] for f in fl), 0), outdoor=r(sum(f["outdoor"] for f in fl), 0),
                    covered=r(sum(f["covered"] for f in fl), 0), front_min=r(lo or 0, 0), front_max=r(hi or 0, 0), floors=fl)
        options.append(dict(key=key, name=NAMES[key], label=LABELS[key], palette=PALETTES[key], about=ABOUT[key], figures=figs,
                            slabs=res["slabs"], beams=res["beams"], walls=o.walls, windows=o.windows, lights=o.lights, palms=o.palms))
    lo, hi = front_range(site, "o1", S0)
    abf = ab["floors"]
    asbuilt = dict(rooms=r(sum(f["rooms"] for f in abf), 0), outdoor=r(sum(f["outdoor"] for f in abf), 0),
                   covered=r(sum(f["covered"] for f in abf), 0), open_rooms=r(sum(f["open_rooms"] for f in abf), 0),
                   front_min=r(lo or 0, 0), front_max=r(hi or 0, 0), floors=abf)
    built = dict(
        text="Poured, and kept in every option: the slabs up to the 2nd floor (B to N), the 3rd floor slab from G to N, "
             "every column and both lift cores. Free: the slabs from the 3rd floor up between B and G, from the 4th "
             "floor up between G and N, and the roof. The ground and 1st floors keep their walls and windows.",
        split_x=r(site.XS / 1000), west_top="2", east_top="3")
    return dict(note="Ideas for the look, on the structure as built: not the as-built, and not checked by the engineer.",
                built=built, asbuilt=asbuilt, options=options)
