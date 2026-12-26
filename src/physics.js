// Motion around a black hole that doesn't spin, on the CPU.
//
// Units: the horizon's radius and the speed of light are both 1. For the hole shown here, one
// unit of length is a light-second and one unit of time is a second.
//
// Two times appear. `t` is what a faraway clock says (Schwarzschild time). `T = t + ln(r - 1)`
// is Kerr-Schild time, which has no trouble at the horizon: things that fall in cross it at a
// finite T. Everything that moves is described with T, here and in the shader.

export const LIGHT_SECOND = 299792.458; // km
export const INNERMOST_ORBIT = 3; // closer in, no circular orbit is stable

/** How fast the clock of someone hovering at r runs, compared to one far away. */
export const hoverRate = (r) => Math.sqrt(1 - 1 / r);

/** Angle per unit of t (or T) on a circular orbit. */
export const orbitSpeed = (r) => Math.sqrt(0.5 / r ** 3);

/** What a tape measure hanging down from someone hovering at r to the horizon would say. */
export const heightAbove = (r) => Math.sqrt(r * (r - 1)) + Math.log(Math.sqrt(r) + Math.sqrt(r - 1));

/**
 * Follows something with energy E and angular momentum L (both per mass, and constant) from
 * distance r with radial speed v = dr/dtau, until `done(state, before)`.
 */
function travel(E, L, r, v, done) {
  const dT = (r, v) => (E * E * (r + 1) + (1 + (L / r) ** 2) / r) / (E * r - v); // per own time
  const slope = ([r, v]) => [
    v, -0.5 / r ** 2 + L ** 2 / r ** 3 - (1.5 * L ** 2) / r ** 4, L / r ** 2, dT(r, v),
  ];
  // Runge-Kutta in its own time. State: r, dr/dtau, angle, T, and own time itself
  let state = [r, v, 0, 0, 0];
  const path = [state];
  for (let before = null; !before || !done(state, before);) {
    if (state[3] > 2000) throw new Error('This path never ends');
    const h = 0.01 * state[0];
    const at = (k, s) => k.map((x, i) => state[i] + s * x);
    const a = slope(state);
    const b = slope(at(a, h / 2));
    const c = slope(at(b, h / 2));
    const d = slope(at(c, h));
    before = state;
    state = [...a.map((x, i) => before[i] + (h / 6) * (x + 2 * b[i] + 2 * c[i] + d[i])), before[4] + h];
    path.push(state);
  }

  const between = (p, q, x) => {
    const [r, v, angle, T, tau] = p.map((_, i) => p[i] + x * (q[i] - p[i]));
    const rate = 1 / dT(r, v);
    return { r, angle, T, tau, vr: v * rate, spin: (L / r ** 2) * rate, rate };
  };
  const find = (column) => (value) => { // for columns that only ever increase
    let [low, high] = [0, path.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (path[middle][column] > value) high = middle;
      else low = middle;
    }
    const [p, q] = [path[low], path[high]];
    return between(p, q, (value - p[column]) / (q[column] - p[column]));
  };
  return { path, between, atAngle: find(2), atTime: find(3) };
}

const evenly = (count, end, sample) => Array.from({ length: count }, (_, i) => sample((end * i) / (count - 1)));

/**
 * A free fall, starting at distance r with a velocity (outward, sideways) that someone hovering
 * there would measure. Returns `samples` at equal steps of T from the release until it is well
 * inside the horizon: distance, angle covered, own time, and their rates of change per T.
 * `outline` has the same at equal steps of the angle, until the horizon.
 */
export function fall(r, outward, sideways, count) {
  const gamma = 1 / Math.sqrt(1 - outward ** 2 - sideways ** 2);
  const E = gamma * hoverRate(r);
  const L = gamma * sideways * r;
  const { path, between, atAngle, atTime } = travel(E, L, r, gamma * outward * hoverRate(r), ([r]) => r < 0.2);
  const duration = path.at(-1)[3];
  // The last time it is at the horizon, found from the inside so that whirling doesn't matter
  const inside = path.findIndex((p) => p[0] < 1);
  const [p, q] = [path[inside - 1], path[inside]];
  const crossing = between(p, q, (p[0] - 1) / (p[0] - q[0]));
  return {
    E, L, duration, crossing,
    samples: evenly(count, duration, atTime),
    outline: L > 0 ? evenly(count, crossing.angle, atAngle) : null,
  };
}

/**
 * One lap of an orbit between two distances, from the closest point to the next closest point.
 * Unlike an ellipse, a lap is more than a full circle: `end.angle` says how much.
 */
export function lap(nearest, farthest, count) {
  const [a, b] = [1 - 1 / nearest, 1 - 1 / farthest];
  const L = Math.sqrt((b - a) / (a / nearest ** 2 - b / farthest ** 2)); // from equal E at both ends
  const E = Math.sqrt(a * (1 + (L / nearest) ** 2));
  const { path, between, atAngle, atTime } = travel(E, L, nearest, 0, ([, v], [, before]) => before < 0 && v >= 0);
  const [p, q] = path.slice(-2);
  const end = between(p, q, p[1] / (p[1] - q[1]));
  return {
    E, L, end, duration: end.T,
    samples: evenly(count, end.T, atTime),
    outline: evenly(count, end.angle, atAngle),
  };
}

/**
 * How far T at a camera at distance r is ahead of the T at which the light it sees now passed
 * near the hole.
 */
export function lookBack(r, { delay, bend }) {
  if (!delay) return 0;
  return bend ? r + 2 * Math.log(r - 1) : r;
}
