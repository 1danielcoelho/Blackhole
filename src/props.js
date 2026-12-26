// The spheres: some in orbit, some falling in. Each moves in a plane, so its place is a distance
// and an angle in that plane. The angle counts from the direction `x` towards the direction `z`.

import { fall, lap } from './physics.js';

export const CLOCK = 0; // any other look is 1 + a layer of the texture from textures.js
export const LOOKS = 4;
export const MAX_FALLING = 8;
export const SAMPLES = 1024; // per path
const TURN = 2 * Math.PI;

/** `tilt` is from the plane of the disk, around a horizontal line in the direction `node`. */
const orbiter = ({ look, size, nearest, farthest, tilt, node, start }) => {
  const [c, s] = [Math.cos(node), Math.sin(node)];
  return {
    look, size, nearest, farthest,
    x: [c, 0, s],
    z: [s * Math.cos(tilt), Math.sin(tilt), -c * Math.cos(tilt)],
    start, // T at the closest point of the first lap
    path: lap(nearest, farthest, SAMPLES),
  };
};

/** Tilted, so that they spend most of the time outside of the disk. */
export const ORBITERS = [
  orbiter({ look: CLOCK, size: 0.6, nearest: 6, farthest: 12, tilt: 0.75, node: 5.2, start: -215 }),
  orbiter({ look: 4, size: 0.9, nearest: 10, farthest: 18, tilt: 0.45, node: 1.2, start: -20 }),
];

/** Which lap an orbiter is in at a time: when that began, and its angle and own time then. */
export function lapAt({ start, path }, T) {
  const count = Math.floor((T - start) / path.duration);
  return {
    since: T - start - count * path.duration,
    angle: (count * path.end.angle) % TURN,
    tau: count * path.end.tau,
  };
}

/** How fast an orbiter's clock runs at a time, compared to one far away. */
export function orbiterRate(orbiter, T) {
  const { samples, duration, E } = orbiter.path;
  const { r } = samples[Math.round((lapAt(orbiter, T).since / duration) * (SAMPLES - 1))];
  return (1 - 1 / r) / E;
}

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export class Props {
  constructor() {
    this.T = 0; // now, in the time coordinate of physics.js
    this.falling = [];
    this.slot = 0;
    // Three rows for each path. At equal steps of T: distance, angle, own time; and their rates
    // of change per T. At equal steps of the angle: distance, its change per angle, T.
    this.paths = new Float32Array(4 * SAMPLES * 3 * (ORBITERS.length + MAX_FALLING));
    ORBITERS.forEach((o, i) => this.store(i, o.path));
  }

  store(index, { samples, outline }) {
    const row = 3 * index;
    const write = (row, i, values) => this.paths.set(values, 4 * (row * SAMPLES + i));
    samples.forEach((s, i) => {
      write(row, i, [s.r, s.angle, s.tau]);
      write(row + 1, i, [s.vr, s.spin, s.rate]);
    });
    outline?.forEach((s, i) => write(row + 2, i, [s.r, s.vr / s.spin, s.T]));
    this.changed = true;
  }

  /**
   * Let go of something at a random place, with a small random push. `delay(position)` is how
   * long its light takes to us: it is released that long ago, so that we see it right away.
   */
  drop(look, delay, random = Math.random) {
    const height = 1.4 * (random() - 0.5); // sine of the angle above the disk
    const around = TURN * random();
    const flat = Math.sqrt(1 - height * height);
    const up = [flat * Math.cos(around), height, flat * Math.sin(around)];
    const east = [-Math.sin(around), 0, Math.cos(around)];
    const north = cross(east, up);
    const heading = TURN * random();
    const side = east.map((v, i) => v * Math.cos(heading) + north[i] * Math.sin(heading));
    const r = 8 + 4 * random();
    // Beyond an angular momentum of about 1.9 it could stay in orbit forever
    const sideways = (0.3 + 1.45 * random()) / r;
    return this.release({ look, size: 0.45, r, up, side, outward: 0.1 * (random() - 0.5), sideways }, delay);
  }

  release({ look, size, r, up, side, outward, sideways }, delay = () => 0) {
    const path = fall(r, outward, sideways, SAMPLES);
    const slot = this.slot;
    this.slot = (slot + 1) % MAX_FALLING;
    this.store(ORBITERS.length + slot, path);
    const { angle, vr, spin } = path.crossing; // where the distance is 1
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const position = up.map((v, i) => v * c + side[i] * s);
    const velocity = position.map((v, i) => v * vr + (side[i] * c - up[i] * s) * spin);
    this.falling[slot] = {
      look, size, path,
      x: up,
      z: side,
      start: this.T - delay(up.map((v) => v * r)),
      reach: r + 1, // it never gets further out than this
      crossing: { ...path.crossing, position, velocity },
    };
    return this.falling[slot];
  }

  clear() {
    this.falling = [];
    this.slot = 0;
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

