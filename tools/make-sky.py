"""Makes assets/milkyway.jpg from NASA's Deep Star Maps 2020 (pip install OpenEXR numpy pillow).

Get milkyway_2020_4k_gal.exr from https://svs.gsfc.nasa.gov/4851/, then:
    python tools/make-sky.py milkyway_2020_4k_gal.exr assets/milkyway.jpg
"""
import sys

import numpy as np
import OpenEXR
from PIL import Image

sky = OpenEXR.File(sys.argv[1]).channels()["RGB"].pixels.astype(float)
sky = np.maximum(sky - 0.6 * np.percentile(sky, 30, axis=(0, 1)), 0)
sky = np.minimum(sky, np.percentile(sky, 99.97))  # single bright stars would leave blobs

# Smooth out the grain of faint stars. The shader draws its own, sharp at any magnification.
kernel = np.exp(-0.5 * (np.arange(-6, 7) / 2.0) ** 2)
kernel /= kernel.sum()
sky = sum(w * np.roll(sky, i - 6, 1) for i, w in enumerate(kernel))
padded = np.pad(sky, ((6, 6), (0, 0), (0, 0)), "edge")
sky = sum(w * padded[i : i + sky.shape[0]] for i, w in enumerate(kernel))

sky = np.clip(sky / np.percentile(sky, 99.95), 0, 1)
srgb = np.where(sky < 0.0031308, 12.92 * sky, 1.055 * sky ** (1 / 2.4) - 0.055)
Image.fromarray((255 * srgb + 0.5).astype("uint8")).save(sys.argv[2], quality=80, optimize=True)
