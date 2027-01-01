// A black hole that may spin (Kerr), and how things move around it, on the CPU. Around a star,
// everything is the same down to its surface (exactly if it doesn't turn, and nearly if it does).
//
// Units: the speed of light is 1, and so is the horizon's radius if the hole doesn't spin. The
// mass is 1/2 in these units. See bodies.js for what they are in km and seconds. The hole spins
// around the y axis, and takes z towards x.
//
// Places and times are in Kerr-Schild coordinates: x, y, z and T, which have no trouble at the
// horizon. In these, the metric is flat space plus f l l, where l = (1, n) and n is a unit
// vector. Each place has a `radius` r, which is constant on flattened spheres, and
//   x = r n + a (n turned by 90 degrees around the axis).
//
// The path of anything that falls freely separates into r and n if one counts in "Mino time" s.
// Both then follow simple equations: 1/r moves like on a hill, and n like on a sphere with a
// slope towards the poles. A third part, psi, is how far the hole drags n around with it.

export const FASTEST = 0.998; // spins beyond this can't be reached by swallowing gas

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const aside = ([x, , z]) => [z, 0, -x]; // turned by 90 degrees around the axis, without the height
const add = (a, s, b) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
const turn = ([x, y, z], angle) => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [c * x + s * z, y, c * z - s * x];
};

export class Hole {
  /**
   * `spin` is from 0 to 1, the most a black hole could have. `star` is for something with a
   * surface: its radius, and the angle per T by which it turns.
   */
  constructor(spin = 0, star = null) {
    this.star = star;
    this.spin = spin;
    this.a = spin / 2;
    const root = Math.sqrt(0.25 - this.a ** 2);
    this.outer = 0.5 + root; // radius of the horizon
    this.inner = 0.5 - root; // and of the one inside of it
    this.turning = star ? star.turning : this.a / this.outer; // angle per T of the surface or the horizon
    this.floor = star ? star.radius : this.outer; // nothing can be seen further down
    // The innermost circular orbit that is stable (Bardeen, Press and Teukolsky 1972)
    const p = 1 + Math.cbrt(1 - spin ** 2) * (Math.cbrt(1 + spin) + Math.cbrt(1 - spin));
    const q = Math.sqrt(3 * spin ** 2 + p ** 2);
    this.innermost = 0.5 * (3 + q - Math.sqrt((3 - p) * (3 + p + 2 * q)));
    if (star) this.innermost = Math.max(this.innermost, 1.01 * star.radius); // where a disk would end
  }

  radius(x) {
    const b = dot(x, x) - this.a ** 2;
    return Math.sqrt(0.5 * (b + Math.hypot(b, 2 * this.a * x[1])));
  }

  /** What the metric is made of at a place: r, n and f. */
  field(x) {
    const { a } = this;
    const r = this.radius(x);
    const n = add([r * x[0], 0, r * x[2]], -a, aside(x)).map((v) => v / (r * r + a * a));
    n[1] = x[1] / r;
    return { r, n, f: r / (r * r + (a * n[1]) ** 2) };
  }

  /** How fast the clock of someone hovering at x runs, compared to one far away. */
  hoverRate(x) {
    return Math.sqrt(1 - this.field(x).f);
  }

  /** What a tape measure from someone hovering at x straight down to the horizon or the surface would say. */
  heightAbove(x) {
    const { r, n } = this.field(x);
    // The square root of the height as the variable gets rid of the infinity at the horizon
    const steps = 200;
    const low = Math.sqrt(this.floor - this.outer);
    const h = (Math.sqrt(r - this.outer) - low) / steps;
    let sum = 0;
    for (let i = 0; i <= steps; i++) {
      const at = this.outer + (low + i * h) ** 2;
      const value = 2 * Math.sqrt((at * at + (this.a * n[1]) ** 2) / (at - this.inner));
      sum += value * (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2);
    }
    return (sum * h) / 3;
  }

  /**
   * How far T at a camera at x is ahead of the T at which the light it sees now passed near the
   * hole.
   */
  lookBack(x, { delay, bend }) {
    if (!delay) return 0;
    const r = this.radius(x);
    if (!bend) return r;
    const { outer, inner } = this;
    return r + (2 * (outer * Math.log(r - outer) - (inner && inner * Math.log(r - inner)))) / (outer - inner);
  }

  /** Angle per T on a circular orbit above the equator, in the direction of the spin. */
  orbitSpeed(r) {
    return Math.SQRT1_2 / (r ** 1.5 + this.a * Math.SQRT1_2);
  }

  /** Heat from friction in a thin disk, up to a constant factor (Page and Thorne 1974). */
  friction(r) {
    if (r <= this.innermost) return 0;
    const s = Math.max(this.spin, 1e-6);
    const [x, x0] = [Math.sqrt(2 * r), Math.sqrt(2 * this.innermost)];
    const angle = Math.acos(s);
    const roots = [2 * Math.cos((angle - Math.PI) / 3), 2 * Math.cos((angle + Math.PI) / 3), -2 * Math.cos(angle / 3)];
    let sum = x - x0 - 1.5 * s * Math.log(x / x0);
    roots.forEach((p, i) => {
      const [q, t] = [roots[(i + 1) % 3], roots[(i + 2) % 3]];
      sum -= ((3 * (p - s) ** 2) / (p * (p - q) * (p - t))) * Math.log((x - p) / (x0 - p));
    });
    return sum / (x ** 4 * (x ** 3 - 3 * x + 2 * s));
  }

  // --- Free fall -----------------------------------------------------------------------------
  // The state of a motion is { u, du, n, dn, psi, T, tau }, with u = 1/r, and du and dn per s.
  // `path` holds what never changes: energy E, angular momentum L around the axis, and K, which
  // is the square of all angular momentum if there is no spin.

  /** The motion of something at x that moves with velocity v per own time and has energy E. */
  launch(x, v, E) {
    const { a } = this;
    const { r, n, f } = this.field(x);
    const down = dot(n, v);
    const rate = (E + f * down) / (1 - f); // dT per own time
    const lowered = add(v, f * (rate + down), n);
    const L = x[2] * lowered[0] - x[0] * lowered[2];
    const area = r * r + (a * n[1]) ** 2;
    const dr = r * (v[0] * x[0] + v[2] * x[2]) + n[1] * (r * r + a * a) * v[1]; // per s
    const rest = add(v, -dr / area, n);
    const dn = add([r * rest[0], 0, r * rest[2]], -a, aside(rest)).map((c) => (area * c) / (r * r + a * a));
    dn[1] = (area * rest[1]) / r;
    const drag = (a * (dr + r * E - a * L)) / (r * r - r + a * a);
    const state = { u: 1 / r, du: -dr / (r * r), n, dn: add(dn, -drag, aside(n)), psi: 0, T: 0, tau: 0 };
    const K = dot(state.dn, state.dn) - a * a * (E * E - 1) * n[1] ** 2;
    return { path: { E, L, K }, state };
  }

  /** Rates of change per s. */
  slope({ E, L, K }, { u, du, n, dn }) {
    const { a } = this;
    const r = 1 / u;
    const Q = K - L * L;
    const c = (L - a * E) ** 2 + Q;
    const slant = a * a * (E * E - 1);
    const dr = -du * r * r;
    const P = E * (r * r + a * a) - a * L;
    const inward = (r * r + c) / (P - dr); // (P + dr) / (r^2 - r + a^2), but fine at the horizon
    const hold = -(K + 2 * slant * n[1] ** 2);
    return {
      u: du,
      du: 0.5 + u * (slant - K + u * (1.5 * c - u * 2 * a * a * Q)),
      n: dn,
      dn: [hold * n[0], hold * n[1] + slant * n[1], hold * n[2]],
      psi: a * (inward - E),
      T: a * (L - a * E * (1 - n[1] ** 2)) + P + r * inward,
      tau: r * r + (a * n[1]) ** 2,
    };
  }

  /** States from `state` on, until `done(state)`. Goes back in time if `h` is negative. */
  follow(path, state, done, h = 0.02) {
    const shift = (s, d, h) => ({
      u: s.u + h * d.u, du: s.du + h * d.du, n: add(s.n, h, d.n), dn: add(s.dn, h, d.dn),
      psi: s.psi + h * d.psi, T: s.T + h * d.T, tau: s.tau + h * d.tau,
    });
    const steps = [state];
    while (!done(state)) { // Runge-Kutta
      const ds = h * Math.min(state.u, 0.7 / Math.sqrt(path.K + 1e-9)); // so that r and n change by little
      const a = this.slope(path, state);
      const b = this.slope(path, shift(state, a, ds / 2));
      const c = this.slope(path, shift(state, b, ds / 2));
      const d = this.slope(path, shift(state, c, ds));
      state = shift(shift(shift(shift(state, a, ds / 6), b, ds / 3), c, ds / 3), d, ds / 6);
      steps.push(state);
    }
    return steps;
  }

  /** Place, velocity per T, own time and its rate per T of something in a certain state. */
  whereabouts(path, state) {
    const { a } = this;
    const d = this.slope(path, state);
    const r = 1 / state.u;
    const dr = -state.du * r * r;
    const n = turn(state.n, state.psi);
    const dn = add(turn(state.dn, state.psi), d.psi, aside(n));
    return {
      r, T: state.T, tau: state.tau, rate: d.tau / d.T,
      x: add(n.map((v) => v * r), a, aside(n)),
      v: add(add(n.map((v) => v * dr), r, dn), a, aside(dn)).map((v) => v / d.T),
    };
  }

  /** Clock rate compared to one far away, instead of per T. */
  clockRate({ E, L }, { u, n }) {
    const { a } = this;
    const r = 1 / u;
    const w = r * r + a * a;
    const t = a * (L - a * E * (1 - n[1] ** 2)) + (w * (E * w - a * L)) / (w - r);
    return (r * r + (a * n[1]) ** 2) / t;
  }

  /**
   * Let something go at x, with a velocity v that someone hovering there would measure.
   * `steps` are its states until it is past the horizon or the surface, and `crossing` is that
   * moment. Returns `null` if that takes too long.
   */
  fall(x, v) {
    const { n, f } = this.field(x);
    const E = Math.sqrt((1 - f) / (1 - dot(v, v)));
    const gamma = 1 / Math.sqrt(1 - dot(v, v));
    const slowed = add(v, dot(v, n) * (Math.sqrt(1 - f) - 1), n).map((c) => gamma * c);
    const { path, state } = this.launch(x, slowed, E);
    const end = this.star ? 0.99 * this.floor : Math.max(this.inner + 0.3 * (this.outer - this.inner), 0.2);
    const LONGEST = 200;
    const steps = this.follow(path, state, ({ u, T }) => 1 / u < end || T > LONGEST);
    if (1 / steps.at(-1).u >= end) return null;
    const inside = steps.findIndex(({ u }) => 1 / u < this.floor);
    const [p, q] = [steps[inside - 1], steps[inside]];
    const crossing = between(p, q, (1 / p.u - this.floor) / (1 / p.u - 1 / q.u));
    return { path, steps, crossing };
  }

  /**
   * What never changes on an orbit between two radii that gets up to `height` above the
   * equator, as a fraction of its distance (Schmidt 2002).
   */
  orbit(nearest, farthest, height) {
    const { a } = this;
    const z = height ** 2;
    const [p, q] = [nearest, farthest].map((r) => {
      const D = r * r - r + a * a;
      return {
        d: (r * r + a * a * z) * D, f: r ** 4 + a * a * (r * (r + 1) + z * D),
        g: a * r, h: r * (r - 1) + (z / (1 - z)) * D,
      };
    });
    const det = (i, j) => p[i] * q[j] - p[j] * q[i];
    const [dh, dg, fh, fg, gh] = [det('d', 'h'), det('d', 'g'), det('f', 'h'), det('f', 'g'), det('g', 'h')];
    const root = Math.sqrt(Math.max(gh * (gh * dg ** 2 + fh * dg * dh - fg * dh ** 2), 0));
    const E = Math.sqrt((dh * fh + 2 * dg * gh - 2 * root) / (fh ** 2 + 4 * fg * gh));
    const L = (-p.g * E + Math.sqrt((p.g * E) ** 2 + (p.f * E * E - p.d) * p.h)) / p.h;
    const Q = z * (a * a * (1 - E * E) + (L * L) / (1 - z));
    return { E, L, K: Q + L * L };
  }

  /** The state on such an orbit at radius r and in direction n, if it moves outward and up or not. */
  onOrbit({ E, L, K }, r, n, outward, up) {
    const { a } = this;
    const Q = K - L * L;
    const speed = (E * (r * r + a * a) - a * L) ** 2 - (r * r - r + a * a) * (r * r + (L - a * E) ** 2 + Q);
    const flat = 1 - n[1] ** 2;
    const climb = Math.sqrt(Math.max((K + a * a * (E * E - 1) * n[1] ** 2) * flat - L * L, 0)) * (up ? 1 : -1);
    const dn = aside(n).map((v) => (v * L) / flat);
    dn[0] -= (n[0] * n[1] * climb) / flat;
    dn[1] = climb;
    dn[2] -= (n[2] * n[1] * climb) / flat;
    const du = (Math.sqrt(Math.max(speed, 0)) / (r * r)) * (outward ? -1 : 1);
    return { u: 1 / r, du, n, dn, psi: 0, T: 0, tau: 0 };
  }
}

/** The state a fraction x of the way from p to q. */
export function between(p, q, x) {
  const mix = (a, b) => a + x * (b - a);
  const mix3 = (a, b) => a.map((v, i) => mix(v, b[i]));
  return {
    u: mix(p.u, q.u), du: mix(p.du, q.du), n: mix3(p.n, q.n), dn: mix3(p.dn, q.dn),
    psi: mix(p.psi, q.psi), T: mix(p.T, q.T), tau: mix(p.tau, q.tau),
  };
}

/** The states at certain times, which must be in order, as must the steps. */
export function atTimes(steps, times) {
  let i = 0;
  return times.map((T) => {
    while (i < steps.length - 2 && steps[i + 1].T < T) i++;
    const [p, q] = [steps[i], steps[i + 1]];
    return between(p, q, (T - p.T) / (q.T - p.T));
  });
}
