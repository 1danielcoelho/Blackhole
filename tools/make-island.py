"""Makes assets/manhattan.webp, seen from above and cut out along its shore (pip install pillow rasterio).

- The shore is the largest part of Manhattan in the borough boundaries of New York City:
  https://data.cityofnewyork.us/resource/gthc-hcne.geojson
- The picture is from Sentinel-2, on a day without clouds. It is read straight from the web.

    python tools/make-island.py boroughs.geojson assets
"""
import json
import sys
from math import atan2, cos, degrees, hypot, pi, sin
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image, ImageDraw
from rasterio.warp import reproject, transform
from rasterio.windows import from_bounds

SCENE = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/18/T/WL/2024/5/S2B_18TWL_20240524_0_L2A/TCI.tif"
WIDTH, HEIGHT = 2048, 1024  # like the maps of planets

source, out = map(Path, sys.argv[1:3])
boroughs = json.loads(source.read_text())["features"]
parts = next(f for f in boroughs if f["properties"]["boroname"] == "Manhattan")["geometry"]["coordinates"]
with rasterio.open(SCENE) as scene:
    shore = [np.array(transform("EPSG:4326", scene.crs, *zip(*part[0]))).T for part in parts]
    area = lambda p: abs(np.sum(p[:-1, 0] * p[1:, 1] - p[1:, 0] * p[:-1, 1])) / 2
    shore = max(shore, key=area)
    # Lay it down along its longest side, with the south on the left
    spread = shore - shore.mean(axis=0)
    a = 0.5 * atan2(2 * np.sum(spread[:, 0] * spread[:, 1]), np.sum(spread[:, 0] ** 2 - spread[:, 1] ** 2))
    a += pi if sin(a) < 0 else 0
    along, across = np.array([cos(a), sin(a)]), np.array([-sin(a), cos(a)])
    flat = np.stack([shore @ along, shore @ across], axis=1)
    middle = (flat.min(axis=0) + flat.max(axis=0)) / 2
    flat -= middle
    radius = max(hypot(*p) for p in flat) * 1.005
    per_pixel = 2 * radius / WIDTH
    print(f"{np.ptp(flat[:, 0]) / 1000:.1f} km long, {np.ptp(flat[:, 1]) / 1000:.1f} km wide, turned by {degrees(a):.0f} degrees")
    print(f"Radius for props.js: {radius / 1000:.2f} km")

    window = from_bounds(*shore.min(axis=0) - 500, *shore.max(axis=0) + 500, scene.transform).round_offsets().round_lengths()
    picture = scene.read([1, 2, 3], window=window)
    corner = along * (middle[0] - radius) + across * (middle[1] + radius / 2)
    grid = rasterio.Affine(along[0] * per_pixel, -across[0] * per_pixel, corner[0], along[1] * per_pixel, -across[1] * per_pixel, corner[1])
    image = np.zeros((3, HEIGHT, WIDTH), np.uint8)
    reproject(picture, image, src_transform=scene.window_transform(window), src_crs=scene.crs,
              dst_transform=grid, dst_crs=scene.crs, resampling=rasterio.enums.Resampling.cubic)

mask = Image.new("L", (2 * WIDTH, 2 * HEIGHT))
ImageDraw.Draw(mask).polygon([(2 * (WIDTH / 2 + x / per_pixel), 2 * (HEIGHT / 2 - y / per_pixel)) for x, y in flat], fill=255)
island = Image.fromarray(image.transpose(1, 2, 0))
island.putalpha(mask.resize((WIDTH, HEIGHT), Image.BOX))
island.save(out / "manhattan.webp", quality=82, method=6)
