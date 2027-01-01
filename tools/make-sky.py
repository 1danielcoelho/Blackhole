"""Makes the sky in assets/ (pip install OpenEXR numpy pillow).

- milkyway_2020_8k_gal.exr and hiptyc_2020_8k_gal.exr from https://svs.gsfc.nasa.gov/4851/
- stars.8.json from https://github.com/ofrohn/d3-celestial/tree/master/data

    python tools/make-sky.py folder-with-these assets

The stars that are bright enough to stand out go to stars.bin, as points, so that they stay sharp
at any magnification. The rest is in milkyway.webp, and in half the size for phones. Both are in
galactic coordinates.
"""
import json
import sys
from pathlib import Path

import numpy as np
import OpenEXR
from PIL import Image

source, out = map(Path, sys.argv[1:3])


def read(name):
    return OpenEXR.File(str(source / name)).channels()["RGB"].pixels.astype(np.float32)


# --- The Milky Way, and all stars that are not in the catalogue ---
faint = read("hiptyc_2020_8k_gal.exr")
bright = faint.max(2) > 0.04
for axis, reach in ((0, 4), (1, 4)):
    bright = np.any([np.roll(bright, i, axis) for i in range(-reach, reach + 1)], axis=0)
faint[bright] = 0
sky = read("milkyway_2020_8k_gal.exr") + faint
sky = np.minimum(sky, 0.25)
for name, step in (("milkyway.webp", 1), ("milkyway-small.webp", 2)):
    height, width = sky.shape[0] // step, sky.shape[1] // step
    small = sky.reshape(height, step, width, step, 3).mean((1, 3)) / 0.25
    srgb = np.where(small < 0.0031308, 12.92 * small, 1.055 * small ** (1 / 2.4) - 0.055)
    Image.fromarray((255 * srgb + 0.5).astype("uint8")).save(out / name, quality=50, method=6)

# --- The stars ---
CELLS = 40  # per side of each face of a cube, as in sky.js
stars = json.loads((source / "stars.8.json").read_text())["features"]
ra, dec = np.radians(np.array([s["geometry"]["coordinates"] for s in stars])).T
magnitude = np.array([float(s["properties"]["mag"]) for s in stars])
colour = np.array([float(s["properties"]["bv"] or 0.5) for s in stars]).clip(-0.4, 2)
temperature = 4600 * (1 / (0.92 * colour + 1.7) + 1 / (0.92 * colour + 0.62))  # Ballesteros 2012
TO_GALACTIC = np.array([
    [-0.0548755604, -0.8734370902, -0.4838350155],
    [0.4941094279, -0.4448296300, 0.7469822445],
    [-0.8676661490, -0.1980763734, 0.4559837762],
])
d = (TO_GALACTIC @ np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)])).T

axis = np.abs(d).argmax(1)
row = np.arange(len(d))
largest = d[row, axis]
face = axis + 3 * (largest < 0)
u = d[row, (axis + 1) % 3] / abs(largest)
v = d[row, (axis + 2) % 3] / abs(largest)
cell = lambda w: ((w * 0.5 + 0.5) * CELLS).astype(int).clip(0, CELLS - 1)
order = np.argsort((face * CELLS + cell(v)) * CELLS + cell(u), kind="stable")
packed = np.zeros(len(d), dtype=[("u", "<u2"), ("v", "<u2"), ("face", "u1"), ("magnitude", "u1"), ("temperature", "<u2")])
packed["u"] = np.round((u * 0.5 + 0.5) * 65535)
packed["v"] = np.round((v * 0.5 + 0.5) * 65535)
packed["face"] = face
packed["magnitude"] = np.round((magnitude + 2) * 25)
packed["temperature"] = np.round(temperature).clip(2000, 60000)
(out / "stars.bin").write_bytes(packed[order].tobytes())
counts = np.bincount((face * CELLS + cell(v)) * CELLS + cell(u))
print(len(d), "stars, at most", counts.max(), "in a cell")
