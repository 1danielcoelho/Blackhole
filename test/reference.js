// An independent way to follow light and other things around a spinning black hole, to compare
// with: Hamilton's equations in Kerr-Schild coordinates, straight from the metric. Slow, but it
// shares nothing with the equations in physics.js and shader.js.

/** f and l of the metric, which is flat space plus f l l. The first part of l is 1. */
function metric([x, y, z], a) {
  const b = x * x + y * y + z * z - a * a;
  const r = Math.sqrt((b + Math.sqrt(b * b + 4 * a * a * y * y)) / 2);
  // Visser (arXiv:0706.0622), with his x, y, z called z, x, y here
  const s = r * r + a * a;
  return { r, f: r ** 3 / (r ** 4 + a * a * y * y), l: [(r * x - a * z) / s, y / r, (r * z + a * x) / s] };
}

/** `p` is the momentum with lower indices, without its time part, which is -E. */
function slope(x, p, E, a) {
  const pull = (x) => {
    const { f, l } = metric(x, a);
    return [f, l, E + l[0] * p[0] + l[1] * p[1] + l[2] * p[2]];
  };
  const [f, l, S] = pull(x);
  const force = [0, 1, 2].map((i) => {
    const h = 1e-5;
    const [up, down] = [h, -h].map((d) => {
      const [f, , S] = pull(x.map((v, k) => v + (k === i ? d : 0)));
      return (f * S * S) / 2;
    });
    return (up - down) / (2 * h);
  });
  return { x: p.map((v, i) => v - f * S * l[i]), p: force, T: E + f * S };
}

/** Moves on by `h` of the affine parameter, or of own time. */
export function step({ x, p, T, E }, h, a) {
  const shift = (d, s) => [x.map((v, i) => v + s * d.x[i]), p.map((v, i) => v + s * d.p[i])];
  const k1 = slope(x, p, E, a);
  const k2 = slope(...shift(k1, h / 2), E, a);
  const k3 = slope(...shift(k2, h / 2), E, a);
  const k4 = slope(...shift(k3, h), E, a);
  const sum = (u, v, w, z) => (h / 6) * (u + 2 * v + 2 * w + z);
  return {
    E,
    x: x.map((v, i) => v + sum(k1.x[i], k2.x[i], k3.x[i], k4.x[i])),
    p: p.map((v, i) => v + sum(k1.p[i], k2.p[i], k3.p[i], k4.p[i])),
    T: T + sum(k1.T, k2.T, k3.T, k4.T),
  };
}

export const radius = (x, a) => metric(x, a).r;

/** Lower the index of (rate, v), and the other way around. */
export function lower(x, rate, v, a) {
  const { f, l } = metric(x, a);
  const s = f * (rate + l[0] * v[0] + l[1] * v[1] + l[2] * v[2]);
  return { E: rate - s, p: v.map((c, i) => c + s * l[i]) };
}

/** The frequency of light for something that moves with v per own time, and T by `rate`. */
export function frequency({ x, p, E }, rate, v, a) {
  const { x: up, T } = slope(x, p, E, a);
  const down = lower(x, rate, v, a);
  return down.E * T - down.p[0] * up[0] - down.p[1] * up[1] - down.p[2] * up[2];
}

/** Light that arrives at a hovering camera from direction d, with frequency 1 there. */
export function arriving(x, d, a) {
  const { f, l } = metric(x, a);
  const E = Math.sqrt(1 - f);
  const along = d[0] * l[0] + d[1] * l[1] + d[2] * l[2];
  const v = d.map((c, i) => -(c + l[i] * along * (E - 1)));
  const rate = (E + f * (v[0] * l[0] + v[1] * l[1] + v[2] * l[2])) / (1 - f);
  return { x, T: 0, ...lower(x, rate, v, a) };
}

/** Follows light back in time until `done(light)`. Returns null if it never is. */
export function trace(light, a, done, fineness = 0.02) {
  const horizon = 0.5 + Math.sqrt(0.25 - a * a);
  for (let i = 0; i < 100000; i++) {
    const r = radius(light.x, a);
    // Smaller near the horizon, and where the forces are strong
    const next = step(light, -fineness * Math.min(r, 2 * (r - horizon), 5 / Math.hypot(...light.p)), a);
    if (done(next, light)) return next;
    light = next;
  }
  return null;
}
