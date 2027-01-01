"""Makes the maps of planets and moons in assets/ (pip install pillow).

- 2k_jupiter.jpg, 2k_neptune.jpg, 2k_earth_daymap.jpg and 2k_earth_clouds.jpg from
  https://www.solarsystemscope.com/textures/
- phobos.jpg from "Images and Textures" in https://github.com/nasa/NASA-3D-Resources

    python tools/make-looks.py folder-with-these assets
"""
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageOps

source, out = map(Path, sys.argv[1:3])
read = lambda name: Image.open(source / name).convert("RGB").resize((2048, 1024), Image.LANCZOS)
white = Image.new("RGB", (2048, 1024), (255, 255, 255))
looks = {
    "jupiter": read("2k_jupiter.jpg"),
    "neptune": read("2k_neptune.jpg"),
    "earth": Image.composite(white, read("2k_earth_daymap.jpg"), read("2k_earth_clouds.jpg").convert("L")),
}
# As dark blue as it's often shown, Neptune only is with more contrast (Irwin et al. 2024)
grey = looks["neptune"].convert("L").convert("RGB")
pale = ImageChops.multiply(ImageOps.autocontrast(grey, cutoff=0.1).point(lambda v: 190 + v // 4), Image.new("RGB", (2048, 1024), (150, 205, 228)))
looks["neptune"] = Image.blend(pale, looks["neptune"], 0.15)
looks["phobos"] = ImageOps.colorize(ImageOps.autocontrast(read("phobos.jpg").convert("L"), cutoff=0.5), (28, 24, 21), (196, 180, 164))
for name, image in looks.items():
    image.save(out / f"{name}.jpg", quality=82, optimize=True)
