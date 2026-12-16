/* The building's skin, worked out in the page so a slab edge tried at another distance redraws at once: the external
   walls with the architect's windows in them, the walls set back behind balconies, the glass balustrades, the white
   slab-edge bands, the soffit downlights and the roof parapet. The rules are structure/lexstruct/facade.py's (read
   that for the why); the inputs are viewer-data.json's architecture.edit block (lexstruct/export.py).
   Plans are in mm, x and y as the as-built record; the output is in metres, like the rest of the architecture layer.
   It runs in the page (window.LexSkin) and in Node (require), where it is checked against the Python. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LexSkin = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const round = (v, n = 3) => {
    const r = Number(v.toFixed(n)); // as Python's round() on the float's exact value
    return Object.is(r, -0) ? 0 : r;
  };
  const q = (v) => Math.round(v * 10) / 10; // plans to 0.1 mm, so lines from different sources meet exactly
  const toM = (p) => [round(p[0] / 1000), round(p[1] / 1000)];

  // ------------------------------------------------------------------ plan geometry
  function inPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  const normBox = (b) => [q(Math.min(b[0], b[2])), q(Math.min(b[1], b[3])), q(Math.max(b[0], b[2])), q(Math.max(b[1], b[3]))];
  const inBox = (x, y, b) => x > b[0] && x < b[2] && y > b[1] && y < b[3];
  function find(vs, v) {
    // i with vs[i] <= v < vs[i + 1], or -1
    if (vs.length < 2 || v < vs[0] || v >= vs[vs.length - 1]) return -1;
    let lo = 0, hi = vs.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (vs[mid] <= v) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  // A plan region as the cells between given x and y lines: exact for square-cornered outlines like this building's.
  function Region(xs, ys, test) {
    this.xs = Array.from(new Set(xs.map(q))).sort((a, b) => a - b);
    this.ys = Array.from(new Set(ys.map(q))).sort((a, b) => a - b);
    this.nx = Math.max(0, this.xs.length - 1);
    this.ny = Math.max(0, this.ys.length - 1);
    this.cells = new Uint8Array(this.nx * this.ny);
    for (let i = 0; i < this.nx; i++) {
      const cx = (this.xs[i] + this.xs[i + 1]) / 2;
      for (let j = 0; j < this.ny; j++) if (test(cx, (this.ys[j] + this.ys[j + 1]) / 2)) this.cells[i * this.ny + j] = 1;
    }
  }
  Region.prototype.on = function (i, j) {
    return i >= 0 && j >= 0 && i < this.nx && j < this.ny && this.cells[i * this.ny + j] === 1;
  };
  Region.prototype.contains = function (x, y) {
    const i = find(this.xs, x), j = find(this.ys, y);
    return i >= 0 && j >= 0 && this.on(i, j);
  };
  Region.prototype.empty = function () {
    return !this.cells.some((c) => c === 1);
  };
  // as facade.py's _polys: when the region is in several parts, parts of 0.01 m2 or less are left out
  Region.prototype.keepParts = function (minArea = 1e4) {
    const { nx, ny, xs, ys } = this;
    const comp = new Int32Array(nx * ny).fill(-1);
    const areas = [];
    for (let s = 0; s < nx * ny; s++) {
      if (!this.cells[s] || comp[s] >= 0) continue;
      const id = areas.length;
      let area = 0;
      const stack = [s];
      comp[s] = id;
      while (stack.length) {
        const c = stack.pop();
        const i = Math.floor(c / ny), j = c % ny;
        area += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
        const next = [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]];
        for (const [a, b] of next) {
          if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
          const k = a * ny + b;
          if (this.cells[k] && comp[k] < 0) {
            comp[k] = id;
            stack.push(k);
          }
        }
      }
      areas.push(area);
    }
    if (areas.length > 1) for (let s = 0; s < nx * ny; s++) if (comp[s] >= 0 && areas[comp[s]] <= minArea) this.cells[s] = 0;
    return this;
  };
  // The region's outline as straight runs with the side the outside is on (facade.py's edges): dir 'h' runs along x
  // at y = c, 'v' along y at x = c; f = +1 when the outside is towards +y ('h') or +x ('v').
  Region.prototype.edges = function () {
    const { xs, ys, nx, ny } = this;
    const out = [];
    const mk = (dir, c, s0, s1, f) => out.push({ dir, c, s0, s1, f, len: s1 - s0 });
    for (let j = 0; j <= ny; j++) {
      let run = null;
      for (let i = 0; i <= nx; i++) {
        const below = i < nx && this.on(i, j - 1), above = i < nx && this.on(i, j);
        const f = below && !above ? 1 : above && !below ? -1 : 0;
        if (run && run.f !== f) {
          mk("h", ys[j], run.a, xs[i], run.f);
          run = null;
        }
        if (f && !run) run = { a: xs[i], f };
      }
    }
    for (let i = 0; i <= nx; i++) {
      let run = null;
      for (let j = 0; j <= ny; j++) {
        const left = j < ny && this.on(i - 1, j), right = j < ny && this.on(i, j);
        const f = left && !right ? 1 : right && !left ? -1 : 0;
        if (run && run.f !== f) {
          mk("v", xs[i], run.a, ys[j], run.f);
          run = null;
        }
        if (f && !run) run = { a: ys[j], f };
      }
    }
    return out;
  };

  // The edges of a polygon (a list of corners) the way facade.py's edges() gives them: turned anticlockwise, with
  // the outward normal n, and a straight run in one piece even where the corners list has a zero-length step in it.
  function ringEdges(poly) {
    let a2 = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], r = poly[(i + 1) % poly.length];
      a2 += p[0] * r[1] - r[0] * p[1];
    }
    const pts = a2 < 0 ? poly.slice().reverse() : poly;
    const run = [];
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
      const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
      if (L < 1) continue;
      const nx = dy / L, ny = -dx / L;
      const e = { p: [x0, y0], q: [x1, y1], n: [nx, ny], len: L };
      if (Math.abs(dy) < 1) Object.assign(e, { dir: "h", c: (y0 + y1) / 2, s0: Math.min(x0, x1), s1: Math.max(x0, x1), f: ny > 0 ? 1 : -1 });
      else if (Math.abs(dx) < 1) Object.assign(e, { dir: "v", c: (x0 + x1) / 2, s0: Math.min(y0, y1), s1: Math.max(y0, y1), f: nx > 0 ? 1 : -1 });
      else e.dir = "d";
      if (run.length && straightOn(run[run.length - 1], e)) run[run.length - 1] = join(run[run.length - 1], e);
      else run.push(e);
    }
    if (run.length > 1 && straightOn(run[run.length - 1], run[0])) {
      run[0] = join(run[run.length - 1], run[0]);
      run.pop();
    }
    return run;
  }
  function straightOn(a, b) {
    return (a.dir === "h" || a.dir === "v") && a.dir === b.dir && a.f === b.f && Math.abs(a.c - b.c) < 1 && Math.hypot(a.q[0] - b.p[0], a.q[1] - b.p[1]) < 1;
  }
  function join(a, b) {
    return Object.assign({}, a, { q: b.q, len: a.len + b.len, s0: Math.min(a.s0, b.s0), s1: Math.max(a.s1, b.s1) });
  }

  // the stretch a..b along an axis edge, moved `off` mm along its outward normal (facade.py's _seg)
  function seg(e, a, b, off) {
    if (e.dir === "h") {
      const y = e.c + off * e.f;
      return [[a, y], [b, y]];
    }
    const x = e.c + off * e.f;
    return [[x, a], [x, b]];
  }
  // [lo, hi] less the cuts
  function subtract(lo, hi, cuts) {
    let pieces = [[lo, hi]];
    for (const [a, b] of cuts) {
      if (!(b > a)) continue;
      const next = [];
      for (const [p, r] of pieces) {
        if (b <= p || a >= r) {
          next.push([p, r]);
          continue;
        }
        if (a > p) next.push([p, a]);
        if (b < r) next.push([b, r]);
      }
      pieces = next;
    }
    return pieces.sort((u, v) => u[0] - v[0]);
  }
  // the part of an axis segment's line that is within d of an axis run (both {dir, c, s0, s1})
  function nearStretch(sg, e, d) {
    if (sg.dir === e.dir) {
      const off = Math.abs(sg.c - e.c);
      if (off >= d) return null;
      const h = Math.sqrt(d * d - off * off);
      return [e.s0 - h, e.s1 + h];
    }
    const gap = Math.max(0, e.s0 - sg.c, sg.c - e.s1);
    if (gap >= d) return null;
    const h = Math.sqrt(d * d - gap * gap);
    return [e.c - h, e.c + h];
  }
  function distToRun(x, y, e) {
    if (e.dir === "h") return Math.hypot(Math.max(e.s0 - x, 0, x - e.s1), y - e.c);
    return Math.hypot(x - e.c, Math.max(e.s0 - y, 0, y - e.s1));
  }
  // the area of a polygon inside a box (Sutherland-Hodgman)
  function clipArea(poly, b) {
    let pts = poly;
    const clip = (inside, cut) => {
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        const P1 = pts[i], P0 = pts[(i + pts.length - 1) % pts.length];
        const i1 = inside(P1), i0 = inside(P0);
        if (i1) {
          if (!i0) out.push(cut(P0, P1));
          out.push(P1);
        } else if (i0) out.push(cut(P0, P1));
      }
      pts = out;
    };
    const atX = (x) => (p, r) => [x, p[1] + ((r[1] - p[1]) * (x - p[0])) / (r[0] - p[0])];
    const atY = (y) => (p, r) => [p[0] + ((r[0] - p[0]) * (y - p[1])) / (r[1] - p[1]), y];
    clip((p) => p[0] >= b[0], atX(b[0]));
    if (pts.length) clip((p) => p[0] <= b[2], atX(b[2]));
    if (pts.length) clip((p) => p[1] >= b[1], atY(b[1]));
    if (pts.length) clip((p) => p[1] <= b[3], atY(b[3]));
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], r = pts[(i + 1) % pts.length];
      a2 += p[0] * r[1] - r[0] * p[1];
    }
    return Math.abs(a2) / 2;
  }

  // ------------------------------------------------------------------ facade.py's rules
  function gridRef(gx, gy) {
    gx = Object.assign({}, gx);
    gy = Object.assign({}, gy);
    if (!("A" in gx) && "B" in gx) gx.A = gx.B - 3750;
    if (!("1" in gy) && "2" in gy) gy["1"] = gy["2"] - 3750;
    return [gx, gy];
  }
  function place(w, gx, gy) {
    const [a0, a1, fr] = w.along;
    const [lines, alongs] = w.dir === "h" ? [gy, gx] : [gx, gy];
    const L = lines[w.line[0]], A0 = alongs[a0], A1 = alongs[a1];
    if (L === undefined || A0 === undefined || A1 === undefined) return null;
    return [L + w.line[1], A0 + fr * (A1 - A0)];
  }
  function freeRuns(e, cover) {
    if (!cover) return [[e.s0, e.s1]];
    const cuts = [];
    for (const b of cover) {
      if (e.dir === "h" ? b[1] <= e.c && e.c <= b[3] : b[0] <= e.c && e.c <= b[2]) cuts.push(e.dir === "h" ? [b[0], b[2]] : [b[1], b[3]]);
    }
    return subtract(e.s0, e.s1, cuts).filter(([a, b]) => b - a >= 150);
  }
  function fit(ws, lo, hi, P) {
    ws = ws.slice().sort((u, v) => u.mid - v.mid);
    for (const w of ws) {
      w.a = w.mid - w.w / 2;
      w.b = w.mid + w.w / 2;
      if (w.a < lo + P.JAMB) {
        w.b += lo + P.JAMB - w.a;
        w.a = lo + P.JAMB;
      }
      if (w.b > hi - P.JAMB) {
        w.a -= w.b - (hi - P.JAMB);
        w.b = hi - P.JAMB;
      }
      w.a = Math.max(w.a, lo + P.JAMB);
    }
    for (let k = 0; k + 1 < ws.length; k++) {
      const u = ws[k], v = ws[k + 1];
      if (u.b + P.GAP > v.a) {
        const mid = (u.b + v.a) / 2;
        u.b = mid - P.GAP / 2;
        v.a = mid + P.GAP / 2;
      }
    }
    return ws.filter((w) => w.b - w.a >= 400);
  }

  // One floor's walls (pieces), windows, balustrades and balconies, mm (facade.py's floor_skin). `keep`: slab edges
  // where the outside wall is to stay on the edge whatever the windows' line ({dir, c, lo, hi}), a choice tried in
  // the page: their windows go on the edge, and no balcony opens in front of them.
  function floorSkin(fl, S, roof, windows, P, keep) {
    const [gx, gy] = gridRef(fl.gx, fl.gy);
    const opens = (fl.opens || []).map(normBox);
    const cover = fl.cover && fl.cover.length ? fl.cover.map(normBox) : null;
    const indoor = fl.indoor && fl.indoor.length ? fl.indoor : null;
    const xs = [], ys = [];
    const addPts = (pts) => pts.forEach(([x, y]) => (xs.push(x), ys.push(y)));
    const addBox = (b) => (xs.push(b[0], b[2]), ys.push(b[1], b[3]));
    addPts(S);
    if (roof) addPts(roof);
    opens.forEach(addBox);
    const inE = (x, y) => inPoly(x, y, S) && (!roof || inPoly(x, y, roof)) && !opens.some((b) => inBox(x, y, b));
    const E = new Region(xs, ys, inE).keepParts();
    const Eedges = E.edges();

    // 1. the architect's windows onto this floor's edges, deciding where the wall steps back
    const kept = (e, mid) => !!keep && keep.some((k) => k.dir === e.dir && Math.abs(k.c - e.c) < 1 && mid >= k.lo - 300 && mid <= k.hi + 300);
    const gal = Object.values(gx).sort((a, b) => a - b), galY = Object.values(gy).sort((a, b) => a - b);
    const placed = [], zones = [];
    let dropped = 0;
    for (const w of windows) {
      const pos = place(w, gx, gy);
      if (!pos) {
        dropped++;
        continue;
      }
      const [line, mid] = pos;
      if (cover && cover.some((b) => (w.dir === "h" ? inBox(mid, line, b) : inBox(line, mid, b)))) continue;
      let best = null;
      for (const facing of [w.facing, -w.facing]) {
        for (const e of Eedges) {
          if (e.dir !== w.dir || e.f !== facing || !(e.s0 - 300 <= mid && mid <= e.s1 + 300)) continue;
          const d = (e.c - line) * e.f;
          if (d < -1500 || d > (kept(e, mid) ? 2 * P.SETBACK_MAX : P.SETBACK_MAX)) continue;
          if (!best || Math.abs(d) < Math.abs(best[1])) best = [e, d];
        }
        if (best) break;
      }
      if (!best) {
        dropped++;
        continue;
      }
      const [e, d] = best;
      const item = { src: w, mid, w: +w.w, dir: w.dir, f: e.f, line: e.c };
      if (d >= P.SNAP && !kept(e, mid)) {
        const grid = w.dir === "h" ? gal : galY;
        const below = grid.filter((g) => g <= mid - w.w / 2 + 400), above = grid.filter((g) => g >= mid + w.w / 2 - 400);
        const a = Math.max(below.length ? Math.max(...below) : e.s0, e.s0);
        const bb = Math.min(above.length ? Math.min(...above) : e.s1, e.s1);
        const lo = Math.min(line, e.c + 50 * e.f), hi = Math.max(line, e.c + 50 * e.f);
        let zone = bb - a > 800 ? (w.dir === "h" ? [a, lo, bb, hi] : [lo, a, hi, bb]) : null;
        if (zone && indoor) {
          const za = (zone[2] - zone[0]) * (zone[3] - zone[1]);
          const inside = indoor.reduce((s, ring) => s + clipArea(ring, zone), 0);
          if (inside > 0.3 * za) zone = null; // the plans editor has a room there, not a balcony
        }
        if (zone) {
          item.line = line;
          zones.push({ box: zone.map(q), dir: w.dir, f: e.f, edge: e.c, line, depth: d, tag: w.tag, sheet: w.sheet });
        }
      }
      placed.push(item);
    }
    zones.forEach((z) => addBox(z.box));
    const E2 = new Region(xs, ys, (x, y) => inE(x, y) && !zones.some((z) => inBox(x, y, z.box))).keepParts();
    const E2edges = E2.edges();

    // 2. walls along the enclosure's edges, cut round the windows on them
    const z0 = fl.z, z1 = fl.z1;
    const walls = [], wins = [];
    const used = new Set();
    for (const e of E2edges) {
      for (const [lo, hi] of freeRuns(e, cover)) {
        const mine = placed.filter((p) => !used.has(p) && p.dir === e.dir && p.f === e.f && Math.abs(p.line - e.c) < 120 && lo - 200 <= p.mid && p.mid <= hi + 200);
        mine.forEach((p) => used.add(p));
        const fitted = fit(mine.map((p) => Object.assign({}, p)), lo, hi, P);
        const ext0 = Math.abs(lo - e.s0) < 1 ? P.WALL_T / 2 : 0, ext1 = Math.abs(hi - e.s1) < 1 ? P.WALL_T / 2 : 0;
        let pos = lo - ext0;
        const pieces = [];
        for (const wd of fitted) {
          if (wd.a > pos) pieces.push([pos, wd.a, z0, z1]);
          const s = wd.src, sill = s.sill, top = Math.min(z0 + sill + s.h, z1 - 50);
          if (sill > 0) pieces.push([wd.a, wd.b, z0, z0 + sill]);
          pieces.push([wd.a, wd.b, top, z1]);
          pos = wd.b;
          const [p0, p1] = seg(e, wd.a, wd.b, 0);
          wins.push({ a: p0, b: p1, n: e.dir === "h" ? [0, e.f] : [e.f, 0], z0: z0 + sill, z1: top, t: P.WALL_T, kind: s.kind, panes: s.panes, tag: s.tag, sheet: s.sheet, width_drawn: s.w, narrowed: wd.b - wd.a < s.w - 50 });
        }
        if (hi + ext1 > pos) pieces.push([pos, hi + ext1, z0, z1]);
        for (const [a, bb, za, zb] of pieces) {
          if (bb - a < 20 || zb - za < 20) continue;
          const [p0, p1] = seg(e, a, bb, -P.WALL_T / 2);
          walls.push({ kind: "facade", a: p0, b: p1, z0: za, z1: zb, t: P.WALL_T });
        }
      }
    }
    dropped += placed.filter((p) => !used.has(p)).length;

    // 3. glass balustrades on the slab edge wherever the floor is open: balconies, terraces, the pool deck
    const bal = [];
    const open2 = !E2.empty();
    for (let i = 0; i < S.length; i++) {
      const [xa, ya] = S[i], [xb, yb] = S[(i + 1) % S.length];
      const dx = xb - xa, dy = yb - ya;
      if (Math.hypot(dx, dy) < 250) continue;
      const dir = Math.abs(dy) < 1 ? "h" : Math.abs(dx) < 1 ? "v" : null;
      if (!dir) continue;
      const sg = dir === "h" ? { dir, c: ya, s0: Math.min(xa, xb), s1: Math.max(xa, xb) } : { dir, c: xa, s0: Math.min(ya, yb), s1: Math.max(ya, yb) };
      const cuts = [];
      if (open2) E2edges.forEach((e) => {
        const c = nearStretch(sg, e, 60);
        if (c) cuts.push(c);
      });
      if (cover) cover.forEach((b) => {
        if (dir === "h" ? b[1] <= sg.c && sg.c <= b[3] : b[0] <= sg.c && sg.c <= b[2]) cuts.push(dir === "h" ? [b[0], b[2]] : [b[1], b[3]]);
      });
      const fwd = dir === "h" ? xb >= xa : yb >= ya;
      for (const [t0, t1] of subtract(sg.s0, sg.s1, cuts)) {
        const L = t1 - t0;
        if (L < 250) continue;
        const [u0, u1] = fwd ? [t0, t1] : [t1, t0];
        const A = dir === "h" ? [u0, sg.c] : [sg.c, u0], B = dir === "h" ? [u1, sg.c] : [sg.c, u1];
        let nx = (B[1] - A[1]) / L, ny = -(B[0] - A[0]) / L;
        if (inPoly((A[0] + B[0]) / 2 + nx * 100, (A[1] + B[1]) / 2 + ny * 100, S)) (nx = -nx), (ny = -ny);
        bal.push({ kind: "balustrade", a: [A[0] - nx * 60, A[1] - ny * 60], b: [B[0] - nx * 60, B[1] - ny * 60], z0, z1: z0 + P.BAL_H, t: 30, edge: i });
      }
    }
    return { walls, windows: wins, balustrades: bal, enclosure: E2, enclosureEdges: E2edges, zones, dropped, placed: placed.length };
  }

  // Downlights under the slab above wherever it is outside this floor's enclosure, along its edges.
  function downlights(Sabove, Ethis, zs, inset, P) {
    const xs = [], ys = [];
    Sabove.forEach(([x, y]) => (xs.push(x), ys.push(y)));
    if (Ethis) xs.push(...Ethis.xs), ys.push(...Ethis.ys);
    const R = new Region(xs, ys, (x, y) => inPoly(x, y, Sabove) && !(Ethis && Ethis.contains(x, y)));
    const Redges = R.edges();
    if (!Redges.length) return [];
    const pts = [];
    for (const e of ringEdges(Sabove)) {
      if (e.dir === "d") continue;
      const n = Math.floor(e.len / P.LIGHT_STEP);
      if (n < 1) continue;
      const step = e.len / n;
      for (let k = 0; k < n; k++) {
        const s = e.s0 + step * (k + 0.5);
        const [x, y] = seg(e, s, s, -inset)[0];
        if (R.contains(x, y) && Redges.every((r) => distToRun(x, y, r) > 250)) pts.push([x, y, zs]);
      }
    }
    return pts;
  }

  // A white band round the slab edge standing 40 mm proud (the renders' floor lines).
  function fascia(S, fl) {
    return ringEdges(S).map((e) => ({
      kind: "fascia", a: [e.p[0] + e.n[0] * 40, e.p[1] + e.n[1] * 40], b: [e.q[0] + e.n[0] * 40, e.q[1] + e.n[1] * 40],
      z0: fl.z - fl.tslab - 270, z1: fl.z + 30, t: 80,
    }));
  }

  // ------------------------------------------------------------------ the as-built slab edges and trying them elsewhere
  // The record's words (lib/asbuilt/format.ts): "300 left of grid D", "on grid D".
  function sideWord(axis, v) {
    if (axis === "x") return v < 0 ? "left of" : "right of";
    return v < 0 ? "above" : "below";
  }
  function offsetText(axis, v, line) {
    const r = Math.round(v);
    if (r === 0) return `on grid ${line}`;
    return `${Math.abs(r)} ${sideWord(axis, r)} grid ${line}`;
  }
  function nearestLine(grid, v) {
    let best = null;
    for (const [id, p] of Object.entries(grid)) if (best === null || Math.abs(p - v) < Math.abs(grid[best] - v)) best = id;
    return best;
  }

  function Building(edit) {
    this.edit = edit;
    this.P = edit.params;
    this.floors = edit.floors.slice().sort((a, b) => a.idx - b.idx);
    this.byKey = {};
    this.floors.forEach((f) => (this.byKey[f.key] = f));
    this.roofKey = edit.roof;
  }
  // where an edge's grid line is on its floor
  Building.prototype.lineOf = function (fl, e) {
    const g = e.axis === "x" ? fl.gx : fl.gy;
    if (g[e.ref] !== undefined) return g[e.ref];
    const [gx, gy] = gridRef(fl.gx, fl.gy);
    const g2 = e.axis === "x" ? gx : gy;
    if (g2[e.ref] !== undefined) return g2[e.ref];
    return e.pos - (e.actual ?? e.design);
  };
  // the edge's distance from its grid line as built (taped, from a column's face, or the drawing where not taped)
  Building.prototype.asBuilt = function (fl, e) {
    return e.pos - this.lineOf(fl, e);
  };
  // every edge's position with the edges being tried: {edgeKey: mm}. A piece of a split edge that was not taped
  // moves with the piece tried, as it follows the taped pieces in the as-built app.
  Building.prototype.positions = function (fl, tries) {
    const t = (tries && tries[fl.key]) || {};
    const pos = {}, delta = {};
    fl.edges.forEach((e) => {
      const v = t[e.key];
      if (typeof v !== "number" || !Number.isFinite(v)) return;
      pos[e.key] = this.lineOf(fl, e) + v;
      if (!(e.group in delta)) delta[e.group] = pos[e.key] - e.pos;
    });
    fl.edges.forEach((e) => {
      if (pos[e.key] === undefined) pos[e.key] = e.pos + (!e.measured && e.group in delta ? delta[e.group] : 0);
    });
    return pos;
  };
  // the slab outline: corner i where edge i meets edge i + 1 (geometry.ts slabCorners)
  Building.prototype.outline = function (fl, tries) {
    const E = fl.edges;
    if (!fl.has_outline || E.length < 4) return null;
    const pos = this.positions(fl, tries);
    const pts = [];
    for (let i = 0; i < E.length; i++) {
      const a = E[i], b = E[(i + 1) % E.length];
      if (a.axis === b.axis) return null;
      const pa = q(pos[a.key]), pb = q(pos[b.key]);
      pts.push(a.axis === "x" ? [pa, pb] : [pb, pa]);
    }
    return pts;
  };
  // each edge as drawn now: its ends (corner i - 1 to corner i), the way out, and its span in grid words
  Building.prototype.edgeLines = function (fl, tries) {
    const pts = this.outline(fl, tries);
    if (!pts) return [];
    let a2 = 0;
    for (let i = 0; i < pts.length; i++) a2 += pts[i][0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * pts[i][1];
    const pos = this.positions(fl, tries);
    const n = pts.length;
    return fl.edges.map((e, i) => {
      const A = pts[(i - 1 + n) % n], B = pts[i];
      const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
      // the outward normal: right of the direction of travel on an anticlockwise outline
      let out = 0;
      if (L > 0.5) {
        const nx = (a2 >= 0 ? dy : -dy) / L, ny = (a2 >= 0 ? -dx : dx) / L;
        out = e.axis === "x" ? Math.sign(nx) : Math.sign(ny);
      }
      const along = e.axis === "x" ? 1 : 0;
      const grid = e.axis === "x" ? fl.gy : fl.gx;
      const span = L > 0.5 ? `${nearestLine(grid, A[along])} to ${nearestLine(grid, B[along])}` : `at ${nearestLine(grid, A[along])}`;
      return { e, i, a: A, b: B, len: L, pos: pos[e.key], out, span, line: this.lineOf(fl, e) };
    });
  };

  const outWall = (level, w) => ({ level, kind: w.kind, a: toM(w.a), b: toM(w.b), z0: round(w.z0 / 1000), z1: round(w.z1 / 1000), t: round(w.t / 1000) });
  const outWindow = (level, w) => ({
    level, a: toM(w.a), b: toM(w.b), n: w.n.slice(), z0: round(w.z0 / 1000), z1: round(w.z1 / 1000), t: round(w.t / 1000),
    kind: w.kind, panes: w.panes, tag: w.tag ?? null, sheet: w.sheet ?? null, w_drawn: w.width_drawn ?? null, narrowed: !!w.narrowed, src: "architect", inner: false,
  });

  // The whole skin with the edges being tried (tries: {floor: {edge: mm from its grid line}}; walls kept on edges:
  // {floor: {edge: true}}): walls (facade, balustrade, fascia, parapet), windows and downlights in metres, as
  // export.py's architecture layer, and for each floor what the page says about its edges.
  Building.prototype.skin = function (tries, walls) {
    const P = this.P;
    const out = { walls: [], windows: [], lights: [], outlines: {}, floors: {} };
    const S = {};
    this.floors.forEach((fl) => {
      S[fl.key] = this.outline(fl, tries);
      out.outlines[fl.key] = S[fl.key];
    });
    const enclosures = {};
    const lv = this.floors;
    for (let i = 0; i < lv.length - 1; i++) {
      const fl = lv[i], nxt = lv[i + 1];
      if (S[fl.key]) {
        const roof = nxt.key === this.roofKey ? S[nxt.key] : null;
        const mine = this.edit.windows.filter((w) => w.floors.includes(fl.key));
        const on = (walls && walls[fl.key]) || {};
        const keep = Object.keys(on).length
          ? this.edgeLines(fl, tries).filter((L) => on[L.e.key] && L.len >= 1).map((L) => {
              const k = L.e.axis === "y" ? 0 : 1;
              return { dir: L.e.axis === "y" ? "h" : "v", c: q(L.pos), lo: Math.min(L.a[k], L.b[k]), hi: Math.max(L.a[k], L.b[k]) };
            })
          : null;
        const sk = floorSkin(fl, S[fl.key], roof, mine, P, keep);
        enclosures[fl.key] = sk.enclosure;
        sk.walls.forEach((w) => out.walls.push(outWall(fl.key, w)));
        sk.balustrades.forEach((w) => out.walls.push(outWall(fl.key, w)));
        sk.windows.forEach((w) => out.windows.push(outWindow(fl.key, w)));
        out.floors[fl.key] = { skin: sk, architect_windows: mine.length, placed: sk.windows.length, balconies: sk.zones.length, left_out: sk.dropped };
      }
      if (S[nxt.key]) {
        const zs = (nxt.z - nxt.tslab) / 1000 - 0.01;
        downlights(S[nxt.key], enclosures[fl.key] || null, zs, fl.idx === 0 ? 1200 : 350, P).forEach(([x, y]) => out.lights.push([round(x / 1000, 2), round(y / 1000, 2), round(zs, 2), fl.key]));
      }
    }
    lv.forEach((fl) => {
      if (S[fl.key] && fl.idx > 0) fascia(S[fl.key], fl).forEach((w) => out.walls.push(outWall(fl.key, w)));
    });
    const roof = this.byKey[this.roofKey];
    const R = roof && S[roof.key];
    if (R) {
      for (let i = 0; i < R.length; i++) {
        const [xa, ya] = R[i], [xb, yb] = R[(i + 1) % R.length];
        out.walls.push({ level: roof.key, kind: "parapet", a: [round(xa / 1000), round(ya / 1000)], b: [round(xb / 1000), round(yb / 1000)], z0: round(roof.z / 1000), z1: round(roof.z / 1000 + 0.6), t: 0.15 });
      }
    }
    return out;
  };

  return { Building, Region, ringEdges, floorSkin, downlights, fascia, offsetText, sideWord, nearestLine, gridRef, place, subtract, inPoly };
});
