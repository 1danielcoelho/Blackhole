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

/** T - t at distance r. */
export const timeOffset = (r) => Math.log(r - 1);

/** How fast the clock of someone hovering at r runs, compared to one far away. */
export const hoverRate = (r) => Math.sqrt(1 - 1 / r);

/** Same for a clock on a circular orbit, whose speed slows it down some more. */
export const orbitRate = (r) => Math.sqrt(1 - 1.5 / r);

/** Angle per unit of t (or T) on a circular orbit. */
export const orbitSpeed = (r) => Math.sqrt(0.5 / r ** 3);

/**
 * A free fall, starting at distance r with a velocity (outward, sideways) that someone hovering
 * there would measure. Returns samples at equal steps of T from the release until it is well
 * inside the horizon: distance, angle covered, own time, and their rates of change per T.
 */
export function fall(r, outward, sideways, count) {
  const gamma = 1 / Math.sqrt(1 - outward ** 2 - sideways ** 2);
  const E = gamma * hoverRate(r); // energy and angular momentum per mass, which never change
  const L = gamma * sideways * r;
  const dT = (r, v) => (E * E * (r + 1) + (1 + (L / r) ** 2) / r) / (E * r - v); // per own time
  const slope = ([r, v]) => [
    v, -0.5 / r ** 2 + L ** 2 / r ** 3 - (1.5 * L ** 2) / r ** 4, L / r ** 2, dT(r, v),
  ];

  // Runge-Kutta in the falling object's own time. State: r, dr/dtau, angle, T
  let state = [r, gamma * outward * hoverRate(r), 0, 0];
  let tau = 0;
  const path = [[...state, tau]];
  while (state[0] > 0.2) {
    if (state[3] > 2000) throw new Error('This orbit never falls in');
    const h = 0.01 * state[0];
    const at = (k, s) => state.map((x, i) => x + s * k[i]);
    const a = slope(state);
    const b = slope(at(a, h / 2));
    const c = slope(at(b, h / 2));
    const d = slope(at(c, h));
    state = state.map((x, i) => x + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i]));
    tau += h;
    path.push([...state, tau]);
  }

  const sample = (when) => { // T only ever increases
    let [low, high] = [0, path.length - 1];
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (path[middle][3] > when) high = middle;
      else low = middle;
    }
    const [p, q] = [path[low], path[high]];
    const x = (when - p[3]) / (q[3] - p[3]);
    const [r, v, angle, T, tau] = p.map((_, i) => p[i] + x * (q[i] - p[i]));
    const rate = 1 / dT(r, v);
    return { r, angle, T, tau, vr: v * rate, spin: (L / r ** 2) * rate, rate };
  };
  const duration = path.at(-1)[3];
  const samples = Array.from({ length: count }, (_, i) => sample((duration * i) / (count - 1)));
  // The last time it is at the horizon, found from the inside so that whirling doesn't matter
  const inside = path.findIndex((p) => p[0] < 1);
  const [p, q] = [path[inside - 1], path[inside]];
  const crossing = sample(p[3] + ((p[0] - 1) / (p[0] - q[0])) * (q[3] - p[3]));
  return { E, L, duration, samples, crossing };
}
