"""The sun over Accra for the 3D page's Solar look: a typical year as the 15th of each month, every half hour the sun
is up, with its azimuth and altitude (degrees) and the sunlight straight from the sun (DNI), from the sky (DHI) and
on flat ground (GHI) in W/m2. Prints the JavaScript array the page carries (SUN in viewer/index.html).

    pip install pvlib && python3 structure/tools/sun_table.py

The sky is pvlib's clear sky scaled, month by month, to about 5 kWh/m2 a day on flat ground over the year (monthly
figures typical of Accra: hazy in the harmattan, cloudy in the rains), split into its direct and sky parts by the
Erbs model. No measured weather year is used: these are typical figures, good to about 10-15 %.
"""
from __future__ import annotations

import json
import sys

import numpy as np
import pandas as pd
import pvlib

LAT, LON = 5.61, -0.17  # East Legon, Accra
GHI_DAY = [5.0, 5.5, 5.6, 5.5, 5.2, 4.4, 4.3, 4.4, 4.8, 5.3, 5.4, 4.9]  # kWh/m2 a day on flat ground, by month


def table():
    loc = pvlib.location.Location(LAT, LON, tz="UTC")
    rows = []
    for m in range(1, 13):
        t = pd.date_range(f"2025-{m:02d}-15 00:15", periods=48, freq="30min", tz="UTC")
        sp = loc.get_solarposition(t)
        cs = loc.get_clearsky(t, model="ineichen", linke_turbidity=4.5)
        ghi = cs["ghi"] * GHI_DAY[m - 1] / (cs["ghi"].sum() * 0.5 / 1000)
        zen = sp["apparent_zenith"]
        erbs = pvlib.irradiance.erbs(ghi, zen.clip(upper=90), t)
        for i in range(len(t)):
            alt = 90 - zen.iloc[i]
            if alt <= 0 or ghi.iloc[i] <= 0:
                continue
            rows.append([m, round(float(sp["azimuth"].iloc[i]), 1), round(float(alt), 1), int(round(np.nan_to_num(erbs["dni"].iloc[i]))),
                         int(round(np.nan_to_num(erbs["dhi"].iloc[i]))), int(round(ghi.iloc[i]))])
    return rows


if __name__ == "__main__":
    rows = table()
    days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    flat = sum(r[5] * 0.5 / 1000 * days[r[0] - 1] for r in rows) / 365
    print(f"// {len(rows)} rows; flat ground {flat:.2f} kWh/m2 a day over the year", file=sys.stderr)
    print("const SUN = " + json.dumps(rows, separators=(",", ":")) + ";")
