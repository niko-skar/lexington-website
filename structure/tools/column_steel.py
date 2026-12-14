#!/usr/bin/env python3
"""Build the 3D column-steel page for one floor.

    python3 structure/tools/column_steel.py structure/private/sheets/sheet-2.json structure/private/steel/index.html \
        [--poured LINE --poured-note "Thu 10 Dec"]

Input is a sheet export from structure/tools/export-sheet.ts (as-built positions of the floor's columns and walls,
plus the floor below). The page template is structure/steel/index.html; this inlines the floor data into it.
The bar layouts, marks and cut lengths live in the template (they come from the engineer's column and wall
details). The output carries as-built positions from the private dataset, so keep it in structure/private/.
"""
import argparse
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]


def poured(spec, note):
    """'5' is one gridline; 'B-G' is the run of lettered gridlines from B to G."""
    if not spec:
        return None
    if "-" in spec:
        a, b = spec.split("-", 1)
        return {"from": a.strip(), "to": b.strip(), "note": note}
    return {"line": spec, "note": note}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("sheet")
    ap.add_argument("out")
    ap.add_argument("--poured", help="gridline poured (5), or a run of gridlines (B-G); shown first")
    ap.add_argument("--poured-note", default="", help="when it was poured, e.g. 'Thu 10 Dec'")
    a = ap.parse_args()

    s = json.loads(pathlib.Path(a.sheet).read_text())
    below = {c["ref"]: c for c in s.get("below", {}).get("columns", [])}
    members = []
    for c in s["columns"]:
        b = below.get(c["ref"])
        members.append({
            "key": c["key"], "ref": c["ref"], "x": c["x"], "y": c["y"], "type": c["name"], "kind": c["kind"],
            "box": c["box"], "design": c["design"], "measured": c["measured"], "status": c["status"],
            "below": b["box"] if b else None, "belowMeasured": bool(b and b["measured"]),
        })
    data = {
        "floor": {k: s["floor"][k] for k in ("key", "name", "level")},
        "exported": s["exported"],
        "grid": {ax: [[g["id"], g["actual"]] for g in s["grid"][ax]] for ax in ("x", "y")},
        "slab": s["corners"],
        "members": members,
        "cores": [{"ref": c["ref"], "box": c["box"], "wall": c.get("wall", 300)} for c in s.get("cores", [])],
        "poured": poured(a.poured, a.poured_note),
    }
    tpl = (ROOT / "steel" / "index.html").read_text()
    assert "/*DATA*/null" in tpl
    out = pathlib.Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(tpl.replace("/*DATA*/null", json.dumps(data, separators=(",", ":")), 1))
    print(f"wrote {out} ({len(members)} members, {out.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
