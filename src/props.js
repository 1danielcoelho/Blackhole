// The spheres: some in orbit, some falling in. Paths are calculated here once, and read by the
// shader from textures.

import { BODIES } from './bodies.js';
import { CELLS, visitNear } from './cells.js';
import { Hole, atTimes } from './physics.js';

// Looks. From JUPITER on, these are the layers of the texture from sky.js.
export const CLOCK = 0;
export const BALL = 1;
const [JUPITER, EARTH, NEPTUNE] = [2, 3, 4];
export const PHOBOS = 5;
export const ISLAND = 6; // flat, and `size` is that of a sphere around it
export const MAX_FALLING = 8;
export const SAMPLES = 1024; // per path
export const ROWS = 3; // per path, in `paths`
const SPACING = 0.05; // between the points of a line, as a fraction of the distance
const CORNER = 0.995; // or less if it turns more than this, the cosine of about 6 degrees

const { hole, quiet } = BODIES;
const around = ({ km }, radius) => radius / km;

// Planets and moons have their real sizes in km
const jupiter = { look: JUPITER, size: around(hole, 69911) };
const earth = { look: EARTH, size: around(hole, 6371) };
const phobos = { look: PHOBOS, size: around(quiet, 11.1) };
const asteroid = { look: PHOBOS, size: around(quiet, 3) };
const manhattan = { look: ISLAND, size: around(quiet, 10.64) };
const planets = [jupiter, { look: NEPTUNE, size: around(hole, 24622) }, earth];
export const BALL_TO_DROP = { look: BALL, size: 0.45 };
export const CLOCK_TO_DROP = { look: CLOCK, size: 0.45 };
export const thingsNear = (body) => (body.star ? [phobos, asteroid] : planets);

/** `tilt` is from the plane of the disk, around a horizontal line in the direction `node`. */
const CLOCK_ORBIT = { look: CLOCK, size: 0.6, nearest: 6, farthest: 12, tilt: 0.75, node: 5.2, start: -215 };
const orbitsAround = (body) => (body.star ? [
  { ...manhattan, nearest: 8, farthest: 9, tilt: 0.3, node: 1.2, start: -120 },
  CLOCK_ORBIT,
] : [
  { ...jupiter, nearest: 10, farthest: 18, tilt: 0.45, node: 1.2, start: -40 },
  { ...earth, nearest: 15, farthest: 17, tilt: -0.3, node: 3.4, start: -210 },
  CLOCK_ORBIT,
]);
export const ORBITING = 3; // at most
export const BALLS = ORBITING + MAX_FALLING;

// Lines, in this order: for each orbit the part behind and the part ahead, then the falls
export const TRAILS = 2 * ORBITING + MAX_FALLING;

// An orbit never ends, so only the part that can be seen around now is known, one sample per
// second. Light from the other side of the hole can be old, and lines go half a lap each way.
const BEFORE = 500;
const CHUNK = 64;
const FASTEST_STEP = 25; // from one frame to the next, about a tenth of an orbit
const OLDEST_LIGHT = 80; // that still matters, before the moment that we see near the hole
const NEWEST_LIGHT = 30; // and after

class Orbit {
  constructor(spec) {
    Object.assign(this, spec);
  }

  /** Continue around another hole, from about where it is. `seen` is T now, near the hole. */
  enter(hole, seen) {
    const before = this.steps && this.stateAt(seen);
    const path = hole.orbit(this.nearest, this.farthest, Math.sin(this.tilt));
    let state;
    if (before) {
      const { n, psi, du, dn, u, tau } = before;
      const [c, s] = [Math.cos(psi), Math.sin(psi)];
      const size = Math.hypot(...n); // it lies between two states, so not exactly 1
      const now = [c * n[0] + s * n[2], n[1], c * n[2] - s * n[0]].map((v) => v / size);
      state = hole.onOrbit(path, 1 / u, now, du < 0, dn[1] > 0);
      Object.assign(state, { T: seen, tau });
    } else {
      state = hole.onOrbit(path, this.nearest, [Math.cos(this.node), 0, Math.sin(this.node)], true, true);
      state.T = seen + this.start;
    }
    this.hole = hole;
    this.path = path;
    this.first = Math.floor(seen) - BEFORE;
    const past = hole.follow(path, state, ({ T }) => T < this.first, -0.04).reverse();
    this.steps = [...past, ...this.onward(state).slice(1)];
    // How long it takes from the closest to the furthest point. Twice that is always at least one
    // full turn, wherever it starts.
    const ends = [];
    this.steps.forEach((s, k) => {
      const last = this.steps[k - 1];
      if (last && last.du < 0 !== s.du < 0) ends.push(last.T + ((s.T - last.T) * last.du) / (last.du - s.du));
    });
    this.half = ends[1] - ends[0];
  }

  onward(state) {
    return this.hole.follow(this.path, state, ({ T }) => T > this.first + SAMPLES, 0.04);
  }

  /** Forget the oldest part and calculate a new one, if it's time. */
  update(seen) {
    if (seen < this.first + BEFORE + CHUNK) return false;
    this.first += CHUNK * Math.floor((seen - this.first - BEFORE) / CHUNK);
    this.steps.push(...this.onward(this.steps.at(-1)).slice(1));
    this.steps.splice(0, this.steps.findIndex(({ T }) => T > this.first) - 1);
    return true;
  }

  /** Let time pass without moving on. */
  hold(time) {
    this.first += time;
    for (const state of this.steps) state.T += time;
  }

  stateAt(T) {
    return atTimes(this.steps, [T])[0];
  }

  /** How fast its clock runs at a time, compared to one far away. */
  clockRate(T) {
    return this.hole.clockRate(this.path, this.stateAt(T));
  }
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export class Props {
  constructor(body = BODIES.hole) {
    this.T = 0; // at the camera, in the time coordinate of physics.js
    this.seen = 0; // T at which the light we see now passed near the hole
    this.turned = 0; // angle by which the horizon has turned until then
    this.falling = [];
    this.slot = 0;
    // For each path: position and own time at equal steps of T, their rates of change, and the
    // points of its line with their T, counted from the start of the path
    this.paths = new Float32Array(4 * SAMPLES * ROWS * BALLS);
    // For each cell, the spheres (first number) and lines (second) near it, one bit each. And
    // for each line and cell, which pieces: the first of them * 65536 + how many.
    this.cells = new Uint32Array(2 * CELLS ** 3);
    this.pieces = new Uint32Array(TRAILS * CELLS ** 3);
    this.passed = 0; // T since the last frame
    this.watched = 0; // seconds of ours since the start
    this.flowed = 0; // T that passed for the gas of the disk, which also can't be followed if it's too fast
    this.rushing = false; // things move too far between two frames to follow them
    this.surround(body, new Hole());
  }

  /** Start with the things that belong to a body. */
  surround(body, hole) {
    this.body = body;
    this.shrink = null; // if it's a star that collapsed: its `start`, and what `collapse` in bodies.js returns
    this.orbiting = orbitsAround(body).map((spec) => new Orbit(spec));
    for (let i = this.orbiting.length; i < ORBITING; i++) {
      this.mark(0, i, [], 0);
      for (const side of [0, 1]) this.mark(1, 2 * i + side, [], 0);
    }
    this.clear();
    this.enter(hole);
  }

  /** Put everything around another hole. What is falling starts again from the same place. */
  enter(hole) {
    this.hole = hole;
    this.orbiting.forEach((o, i) => {
      o.enter(hole, this.seen);
      this.storeOrbit(i);
    });
    this.falling.forEach((f, slot) => this.storeFall(slot, f));
  }

  /** `dt` is how long that takes for the one who is watching, in seconds. */
  update(seen, T, dt = 0) {
    const passed = seen - this.seen;
    this.turned = (this.turned + passed * this.hole.turning) % (2 * Math.PI);
    this.seen = seen;
    this.T = T;
    this.passed = passed;
    this.watched += dt;
    this.flowed += Math.min(passed, 2);
    this.rushing = passed > FASTEST_STEP;
    if (this.rushing) this.orbiting.forEach((o) => o.hold(passed));
    else this.orbiting.forEach((o, i) => o.update(seen) && this.storeOrbit(i));
    for (const fall of this.falling) if (seen > fall.start + fall.crossing.T) fall.gone += dt;
  }

  storeOrbit(i) {
    const { hole, path, steps, first, half, size } = this.orbiting[i];
    const states = atTimes(steps, Array.from({ length: SAMPLES }, (_, k) => first + k));
    const samples = states.map((s) => hole.whereabouts(path, s));
    this.storeSamples(i, samples);
    const now = this.seen - first;
    const line = this.storeLine(i, samples.filter(({ T }) =>
      Math.abs(T - this.seen) < half + OLDEST_LIGHT), first);
    const spacing = Math.max(...line.slice(1).map(({ x }, k) => Math.hypot(...x.map((v, c) => v - line[k].x[c]))));
    const [oldest, newest] = [now - OLDEST_LIGHT, now + CHUNK + NEWEST_LIGHT];
    const near = line.filter(({ T }, k) => k % 2 === 0 && T > oldest - 10 && T < newest + 10);
    this.mark(0, i, near.map(({ x }) => x), size + spacing);
    this.storePieces(2 * i, line, (T) => T > oldest - half && T < newest);
    this.storePieces(2 * i + 1, line, (T) => T > oldest && T < newest + half);
  }

  storeFall(slot, fall) {
    const { hole } = this;
    const i = ORBITING + slot;
    let { velocity } = fall;
    let result;
    // Too much of a push could make it miss the hole, depending on the spin
    while (!(result = hole.fall(fall.place, velocity))) velocity = velocity.map((v) => 0.8 * v);
    const { path, steps, crossing } = result;
    // Nobody sees what happens inside. But parts of the sphere are still outside for a moment,
    // so let it go straight on from the horizon. That lasts longer than needed, because rays
    // take big steps in time there.
    const last = hole.whereabouts(path, crossing);
    fall.duration = last.T + 2.5;
    fall.gone = 0; // for how long, in seconds of the one who is watching
    fall.crossing = last;
    const step = fall.duration / (SAMPLES - 1);
    const known = Math.floor(last.T / step) + 1;
    const samples = atTimes(steps, Array.from({ length: known }, (_, k) => k * step)).map((s) => hole.whereabouts(path, s));
    for (let k = known; k < SAMPLES; k++) {
      const more = k * step - last.T;
      samples.push({ ...last, x: last.x.map((v, c) => v + more * last.v[c]), tau: last.tau + more * last.rate });
    }
    this.storeSamples(i, samples);
    const outside = steps.filter(({ T }) => T < crossing.T).concat(crossing);
    const line = this.storeLine(i, outside.map((s) => hole.whereabouts(path, s)), 0);
    this.mark(0, i, [...line, ...samples.filter(({ T }, k) => k % 4 === 0 && T >= crossing.T), samples.at(-1)].map(({ x }) => x), fall.size + 0.3);
    this.storePieces(2 * ORBITING + slot, line, () => true);
  }

  storeSamples(i, samples) {
    samples.forEach((s, k) => {
      this.paths.set([...s.x, s.tau], 4 * (ROWS * i * SAMPLES + k));
      this.paths.set([...s.v, s.rate], 4 * ((ROWS * i + 1) * SAMPLES + k));
    });
    this.changed = true;
  }

  /** Thins out the points where they are close together. Returns what is left, with T from `first`. */
  storeLine(i, points, first) {
    const line = [];
    points.forEach((p, k) => {
      const last = line.at(-1);
      const distance = last && Math.hypot(...p.x.map((v, c) => v - last.x[c])) / p.r;
      const turned = last && dot(p.v, last.v) < CORNER * Math.sqrt(dot(p.v, p.v) * dot(last.v, last.v));
      if (last && k < points.length - 1 && distance < (turned ? 0.1 * SPACING : SPACING)) return;
      line.push({ x: p.x, v: p.v, T: p.T - first });
    });
    line.forEach(({ x, T }, k) => this.paths.set([...x, T], 4 * ((ROWS * i + 2) * SAMPLES + k)));
    return line;
  }

  /** Sets a bit in all cells near some points, and clears it elsewhere. */
  mark(channel, bit, points, extra) {
    for (let k = channel; k < this.cells.length; k += 2) this.cells[k] &= ~(1 << bit);
    const { cells } = this;
    visitNear(points, extra, (cell, end) => {
      for (; cell < end; cell++) cells[2 * cell + channel] |= 1 << bit;
    });
    this.changed = true;
  }

  storePieces(trail, line, wanted) {
    const pieces = this.pieces.subarray(trail * CELLS ** 3, (trail + 1) * CELLS ** 3);
    pieces.fill(0);
    let spacing = 0;
    const from = line.findIndex(({ T }) => wanted(T));
    const points = line.filter(({ T }) => wanted(T)).map(({ x }) => x);
    for (let k = 1; k < points.length; k++) {
      spacing = Math.max(spacing, Math.hypot(...points[k].map((v, c) => v - points[k - 1][c])));
    }
    // Pieces go from one point to the next, so each point belongs to two
    visitNear(points, 0.05 + spacing / 2, (cell, end, k) => {
      const next = from + Math.min(k + 1, points.length - 1);
      for (; cell < end; cell++) {
        const first = pieces[cell] ? pieces[cell] >>> 16 : from + Math.max(k - 1, 0);
        pieces[cell] = ((first << 16) | (next - first)) >>> 0;
      }
    });
    const bit = 1 << trail;
    pieces.forEach((v, cell) => {
      if (v) this.cells[2 * cell + 1] |= bit;
      else this.cells[2 * cell + 1] &= ~bit;
    });
  }

  /**
   * Let go of something at a random place, with a small random push. `delay(position)` is how
   * long its light takes to us: it is released that long ago, so that we see it right away.
   * Nothing big starts on the side of `viewer`, or it would block the view.
   */
  drop({ look, size }, delay, random = Math.random, viewer = null) {
    const height = 1.4 * (random() - 0.5); // sine of the angle above the disk
    let around = 2 * Math.PI * random();
    if (viewer && size > 0.8) around = Math.atan2(viewer[2], viewer[0]) + Math.PI + 0.65 * (around - Math.PI);
    const flat = Math.sqrt(1 - height * height);
    const up = [flat * Math.cos(around), height, flat * Math.sin(around)];
    const east = [-Math.sin(around), 0, Math.cos(around)];
    const north = cross(east, up);
    const heading = 2 * Math.PI * random();
    const r = 8 + 4 * random();
    const outward = 0.1 * (random() - 0.5);
    const sideways = (1.75 * random()) / r;
    return this.release({
      look, size, place: up.map((v) => v * r),
      velocity: up.map((v, i) => outward * v + sideways * (east[i] * Math.cos(heading) + north[i] * Math.sin(heading))),
    }, delay);
  }

  /** `velocity` is what someone hovering at `place` would measure. */
  release({ look, size, place, velocity }, delay = () => 0) {
    const { slot } = this;
    this.slot = (slot + 1) % MAX_FALLING;
    const fall = { look, size, place, velocity, start: this.T - delay(place) };
    this.falling[slot] = fall;
    this.storeFall(slot, fall);
    return fall;
  }

  clear() {
    this.falling = [];
    this.slot = 0;
    for (let slot = 0; slot < MAX_FALLING; slot++) {
      this.mark(0, ORBITING + slot, [], 0);
      this.mark(1, 2 * ORBITING + slot, [], 0);
    }
  }
}

/** Roughly how long light takes from `from` to a camera at `to`, as a difference in T. */
export function lightDelay(from, to) {
  const [a, b] = [Math.hypot(...from), Math.hypot(...to)];
  const distance = Math.hypot(...from.map((v, i) => v - to[i]));
  // Straight line, plus the extra time spent in the deep part (Shapiro), then from t to T
  const extra = Math.log((a + b + distance) / Math.max(a + b - distance, 1));
  return distance + extra + Math.log((b - 1) / (a - 1));
}
