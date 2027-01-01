// Which spheres and lines are near which place, so that a light ray only has to look at those.
//
// Space is cut into cells that get smaller towards the hole, as the steps of the rays do: they
// are cubes in a space where the distance from the middle is the logarithm of the real one.

export const CELLS = 32; // per side
export const NEAR = 0.2; // distance at the middle
export const FAR = 20; // and at the edge. Everything is closer than that.
// And the stars of the sky are in squares on the faces of a cube
export const SKY_CELLS = 40; // per side of a face
const SPAN = Math.log(FAR / NEAR);

/** Position in cells. The shader has the same. */
function toCells(x) {
  const r = Math.hypot(...x);
  const s = Math.max(Math.log(r / NEAR) / SPAN, 0) / r;
  return x.map((v) => (v * s * 0.5 + 0.5) * CELLS);
}

/**
 * Finds the cells of all rays that could get closer than `extra` to `points[k]`. Calls
 * `visit(first, end, k)` for each row of them.
 */
export function visitNear(points, extra, visit) {
  for (let k = 0; k < points.length; k++) {
    const r = Math.max(Math.hypot(...points[k]), 0.4);
    const [x, y, z] = toCells(points[k]);
    // A ray counts as being where the middle of its current step is, see stepSize in shader.js
    const distance = extra + r * (r < 3 ? 0.2 : 0.08);
    // How many cells that is at most, plus from the middle of a cell to its corner
    const closest = Math.max(r - distance, 0.4);
    const scale = (Math.max(1, Math.log(closest / NEAR)) / (SPAN * closest)) * (CELLS / 2);
    const reach = distance * scale + Math.sqrt(3) / 2;
    const range = (v, half) => [Math.max(0, Math.ceil(v - half - 0.5)), Math.min(CELLS, Math.floor(v + half - 0.5) + 1)];
    const [c0, c1] = range(z, reach);
    for (let c = c0; c < c1; c++) {
      const left = reach ** 2 - (c + 0.5 - z) ** 2;
      const [b0, b1] = range(y, Math.sqrt(left));
      for (let b = b0; b < b1; b++) {
        const [a0, a1] = range(x, Math.sqrt(Math.max(left - (b + 0.5 - y) ** 2, 0)));
        const row = CELLS * (b + CELLS * c);
        if (a0 < a1) visit(row + a0, row + a1, k);
      }
    }
  }
}

/** Which cell a place is in. */
export function cellAt(x) {
  const [a, b, c] = toCells(x).map(Math.floor);
  return a + CELLS * (b + CELLS * c);
}
