// Noise for the clouds of the disk, and for what moves on the stars.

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
