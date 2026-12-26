// The spheres: some on circular orbits, some falling in.

import { fall, orbitRate, orbitSpeed } from './physics.js';

export const CLOCK = 0; // any other look is 1 + a layer of the texture from textures.js
export const LOOKS = 4;
export const MAX_FALLING = 8;
export const SAMPLES = 1024; // per path

const orbiter = (look, size, r, tilt, node, phase) => {
  // The orbit's plane: tilted around a horizontal line in the direction of `node`
  const [c, s] = [Math.cos(node), Math.sin(node)];
  return {
    look, size, r, phase,
    x: [c, 0, s],
    z: [s * Math.cos(tilt), Math.sin(tilt), -c * Math.cos(tilt)],
    speed: orbitSpeed(r),
    rate: orbitRate(r),
    tau: 0,
  };
};

/** Tilted, so that they spend most of the time outside of the disk. */
export const ORBITERS = [
  orbiter(CLOCK, 0.5, 4.5, 1.0, 0.4, 0.9),
  orbiter(1, 0.55, 6.5, 0.6, 2.4, 2.0),
  orbiter(CLOCK, 0.65, 9, 0.7, 5.2, 4.2),
  orbiter(3, 0.9, 12.5, 0.45, 1.2, 1.2),
];

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export class Props {
  constructor() {
    this.T = 0; // now, in the time coordinate of physics.js
    this.falling = [];
    this.slot = 0;
    // For each path, one row of positions + own time and one of velocities + d(own time)/dT
    this.paths = new Float32Array(4 * SAMPLES * 2 * MAX_FALLING);
    this.changed = true;
  }

  /** Orbiting clocks keep running from the moment the page was opened. */
  update(T) {
    for (const o of ORBITERS) {
      o.phase = (o.phase + o.speed * (T - this.T)) % (2 * Math.PI);
      o.tau += o.rate * (T - this.T);
    }
    this.T = T;
  }

  /**
   * Let go of something at a random place, with a small random push. `delay(position)` is how
   * long its light takes to us: it is released that long ago, so that we see it right away.
   */
  drop(look, delay, random = Math.random) {
    const height = 1.4 * (random() - 0.5); // sine of the angle above the disk
    const around = 2 * Math.PI * random();
    const flat = Math.sqrt(1 - height * height);
    const up = [flat * Math.cos(around), height, flat * Math.sin(around)];
    const east = [-Math.sin(around), 0, Math.cos(around)];
    const north = cross(east, up);
    const heading = 2 * Math.PI * random();
    const side = east.map((v, i) => v * Math.cos(heading) + north[i] * Math.sin(heading));
    const r = 8 + 4 * random();
    // Beyond an angular momentum of about 1.9 it could stay in orbit forever
    const sideways = (1.75 * random()) / r;
    return this.release({ look, size: 0.45, r, up, side, outward: 0.1 * (random() - 0.5), sideways }, delay);
  }

  release({ look, size, r, up, side, outward, sideways }, delay = () => 0) {
    const path = fall(r, outward, sideways, SAMPLES);
    const place = (s) => {
      const [c, k] = [Math.cos(s.angle), Math.sin(s.angle)];
      const radial = up.map((v, i) => v * c + side[i] * k);
      const along = up.map((v, i) => side[i] * c - v * k);
      return {
        position: radial.map((v) => v * s.r),
        velocity: radial.map((v, i) => v * s.vr + along[i] * s.r * s.spin),
      };
    };
    const slot = this.slot;
    this.slot = (slot + 1) % MAX_FALLING;
    path.samples.forEach((s, i) => {
      const { position, velocity } = place(s);
      this.paths.set([...position, s.tau], 4 * (2 * slot * SAMPLES + i));
      this.paths.set([...velocity, s.rate], 4 * ((2 * slot + 1) * SAMPLES + i));
    });
    this.changed = true;
    this.falling[slot] = {
      look, size,
      start: this.T - delay(up.map((v) => v * r)),
      reach: r + 1, // it never gets further out than this
      duration: path.duration,
      crossing: { ...path.crossing, ...place(path.crossing) },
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

