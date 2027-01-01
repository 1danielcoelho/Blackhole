// Everything patterned that isn't downloaded: the spheres' looks and the clouds of the disk.

const hash = (x, y, z) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
};
const smooth = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;

/** Smooth random values in 0..1. Coordinates must be positive. Repeats every `period` cells. Written flat because it's hot. */
function noise(x, y, z, period, seed) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const k = Math.floor(z);
  const u = smooth(x - i);
  const v = smooth(y - j);
  const w = smooth(z - k);
  const i0 = (i % period) + seed;
  const i1 = ((i + 1) % period) + seed;
  const j0 = j % period;
  const j1 = (j + 1) % period;
  const k0 = k % period;
  const k1 = (k + 1) % period;
  return mix(
    mix(mix(hash(i0, j0, k0), hash(i1, j0, k0), u), mix(hash(i0, j1, k0), hash(i1, j1, k0), u), v),
    mix(mix(hash(i0, j0, k1), hash(i1, j0, k1), u), mix(hash(i0, j1, k1), hash(i1, j1, k1), u), v),
    w,
  );
}

function fractal(x, y, z, octaves, period, seed) {
  let sum = 0;
  let weight = 0;
  for (let o = 0; o < octaves; o++) {
    const n = 2 ** o;
    sum += noise(x * n, y * n, z * n, period * n, seed + 101 * o) / n;
    weight += 1 / n;
  }
  return sum / weight;
}

export const CLOUD_SIZE = 64;

/** Two different tiling noises, one per channel. */
export function buildClouds() {
  const n = CLOUD_SIZE;
  const data = new Uint8Array(2 * n ** 3);
  let at = 0;
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        for (const seed of [7, 5003]) {
          const v = fractal((4 * x) / n, (4 * y) / n, (4 * z) / n, 4, 4, seed);
          data[at++] = 255 * Math.max(0, Math.min(1, 0.5 + 1.8 * (v - 0.5))); // use the full range
        }
      }
    }
  }
  return data;
}

export const LOOK_WIDTH = 512;
export const LOOK_HEIGHT = 256;

const CRATERS = Array.from({ length: 40 }, (_, i) => {
  const up = 2 * hash(i, 1, 0) - 1;
  const angle = 2 * Math.PI * hash(i, 2, 0);
  const flat = Math.sqrt(1 - up * up);
  return [flat * Math.cos(angle), up, flat * Math.sin(angle), 0.06 + 0.4 * hash(i, 3, 0) ** 4];
});
const blend = (a, b, t) => a.map((v, i) => mix(v, b[i], Math.max(0, Math.min(1, t))));
const BEACH = [[225, 45, 40], [250, 250, 245], [250, 200, 40], [250, 250, 245], [40, 110, 220], [250, 250, 245]];

/** sRGB colour at a point of the unit sphere, given also as fractions around and down. */
const PATTERNS = [
  // Beach ball
  (p, u, v) => (Math.abs(v - 0.5) > 0.44 ? [250, 250, 245] : BEACH[Math.floor(6 * u) % 6]),
  // Checkerboard
  (p, u, v) => ((Math.floor(12 * u) + Math.floor(6 * v)) % 2 ? [245, 240, 230] : [235, 95, 30]),
  // Gas giant
  ([x, y, z], u, v) => {
    const swirl = fractal(3 * x + 9, 9 * y + 9, 3 * z + 9, 4, 64, 11) - 0.5;
    const band = Math.sin(24 * v + 5 * swirl) * 0.5 + 0.5;
    const base = blend([176, 122, 84], [238, 220, 188], band);
    const spot = Math.hypot((u - 0.3) * 2.4, (v - 0.62) * 4);
    return blend([190, 80, 50], base, (spot - 0.2 - 0.1 * swirl) * 20);
  },
  // Oceans, land and ice
  ([x, y, z]) => {
    const height = fractal(1.7 * x + 9, 1.7 * y + 9, 1.7 * z + 9, 6, 64, 3);
    const cloud = fractal(3 * x + 9, 5 * y + 9, 3 * z + 9, 5, 64, 77);
    const land = blend([64, 120, 52], [176, 150, 98], (height - 0.55) * 9);
    const ground = blend([24, 66, 140], land, (height - 0.52) * 60);
    const icy = blend(ground, [240, 245, 250], (Math.abs(y) - 0.84 + 0.2 * (height - 0.5)) * 25);
    return blend(icy, [250, 250, 250], (cloud - 0.55) * 7);
  },
  // Neptune
  ([x, y, z], u, v) => {
    const swirl = fractal(2 * x + 9, 12 * y + 9, 2 * z + 9, 4, 64, 23) - 0.5;
    const base = blend([46, 88, 190], [110, 160, 235], 0.5 + 0.35 * Math.sin(14 * v + 4 * swirl) + swirl);
    const spot = Math.hypot((u - 0.6) * 3, (v - 0.6) * 6);
    return blend([30, 52, 130], base, (spot - 0.25 - 0.1 * swirl) * 12);
  },
  // Rock with craters
  ([x, y, z]) => {
    const rough = fractal(3 * x + 9, 3 * y + 9, 3 * z + 9, 6, 64, 41);
    let shade = 0.5 + 1.3 * (rough - 0.5);
    for (const [cx, cy, cz, size] of CRATERS) {
      const d = Math.hypot(x - cx, y - cy, z - cz) / size + 0.5 * (rough - 0.5);
      if (d < 0.85) shade -= 0.3 * (1 - d * d); // darker inside, with a bright rim
      else if (d < 1.15) shade += 0.25 * (1 - Math.abs(d - 1) / 0.15);
    }
    return blend([72, 62, 54], [202, 186, 168], shade);
  },
];

/** One layer after the other, for a texture array. */
export function buildLooks() {
  const data = new Uint8Array(4 * LOOK_WIDTH * LOOK_HEIGHT * PATTERNS.length);
  let at = 0;
  for (const pattern of PATTERNS) {
    for (let row = 0; row < LOOK_HEIGHT; row++) {
      const v = (row + 0.5) / LOOK_HEIGHT; // 0 at the north pole
      const [s, y] = [Math.sin(Math.PI * v), Math.cos(Math.PI * v)];
      for (let column = 0; column < LOOK_WIDTH; column++) {
        const u = (column + 0.5) / LOOK_WIDTH;
        const angle = 2 * Math.PI * u;
        data.set([...pattern([s * Math.cos(angle), y, s * Math.sin(angle)], u, v), 255], at);
        at += 4;
      }
    }
  }
  return data;
}
