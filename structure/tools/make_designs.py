"""Make designs.json, the 3D page's design options (see lexstruct/designs.py), next to viewer-data.json:

    python3 structure/tools/make_designs.py                  # structure/out/designs.json
    LEX_PRIVATE=1 python3 structure/tools/make_designs.py    # structure/private/out/designs.json

refresh_architecture.py runs it too.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lexstruct.building import PRIVATE, ROOT, Building, private_on  # noqa: E402
from lexstruct.designs import designs  # noqa: E402


def main(b=None):
    out_dir = (PRIVATE / "out") if private_on() else (ROOT / "out")
    vd_path = out_dir / "viewer-data.json"
    vd = json.loads(vd_path.read_text()) if vd_path.exists() else None
    d = designs(b or Building(), vd)
    path = out_dir / "designs.json"
    path.write_text(json.dumps(d, separators=(",", ":")))
    print(f"{path}: {path.stat().st_size // 1024} KB")
    a = d["asbuilt"]
    print(f"  as built: rooms {a['rooms']} m2, balconies and terraces {a['outdoor']} m2 ({a['covered']} covered), "
          f"rooms with no slab over them {a['open_rooms']} m2, front {a['front_min']}-{a['front_max']} mm past grid 7")
    for o in d["options"]:
        f = o["figures"]
        print(f"  {o['name']}: {len(o['walls'])} parts, {len(o['windows'])} windows, {len(o['lights'])} lights, {len(o['palms'])} palms; "
              f"rooms {f['rooms']} m2, outdoor {f['outdoor']} m2 ({f['covered']} covered), front {f['front_min']}-{f['front_max']} mm; "
              f"new slabs {sorted(o['slabs'])}")


if __name__ == "__main__":
    main()
