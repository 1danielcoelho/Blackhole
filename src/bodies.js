// What can be in the center. The equations know only one length, the radius of the horizon of
// a black hole that doesn't spin. What it is in km, and how long light takes for it, follows from
// the mass: both grow with it, and everything else looks the same.

import { FASTEST, Hole, atTimes } from './physics.js';

const LIGHT = 299792.458; // km/s
const HORIZON = 2.95325; // km per mass of the sun
export const MOST_COMPACT = 1.125; // No star can hold itself up if it is smaller (Buchdahl 1959)

const scale = (suns) => ({ suns, km: HORIZON * suns, seconds: (HORIZON * suns) / LIGHT });
const star = { star: true, ...scale(1.4), distance: 19, plasma: 0 };

/**
 * `km` and `seconds` are the units of length and time, and `distance` that of the camera.
 *
 * The stars are real ones, and `turns` is how often they turn per second. What they'd look like is
 * not known, so the rest is a choice: `tilt` of the magnetic axis, `tint` the temperature whose
 * colour they have (real ones have up to millions of K, and no visible differences in colour),
 * and how bright the `plasma` is that is held by the magnetic field.
 */
export const BODIES = {
  // With this mass, Jupiter is a good size
  hole: { star: false, ...scale(26300), distance: 28, tilt: 0 },
  quiet: {
    ...star, name: 'RX J1856.5−3754', turns: 1 / 7.055, tilt: 0.9, tint: 11000,
    about: 'One of the closest neutron stars. Heavier than the sun, but only as big as a city.',
  },
  crab: {
    ...star, name: 'Crab Pulsar', turns: 29.6, tilt: 1.38, tint: 24000,
    about: 'What is left of a star that people saw explode in the year 1054.',
  },
  fastest: {
    ...star, name: 'PSR J1748−2446ad', turns: 716, tilt: 1.38, tint: 24000,
    about: 'The fastest one known. Its equator moves at 18% of the speed of light.',
  },
  magnetar: {
    ...star, name: 'SGR 1806−20', turns: 1 / 7.55, tilt: 0.6, tint: 35000, plasma: 1,
    about: 'A magnetar, the strongest magnets known. In 2004, a flare from it disturbed the upper atmosphere of Earth, from across the galaxy.',
  },
};

/**
 * The spin a star has if it turns by `turning` per T, as a fraction of the most that a black hole
 * could have. From the moment of inertia of typical neutron stars (Lattimer and Schutz 2005).
 */
export function spinOfStar(radius, turning) {
  const compactness = 0.5 / radius;
  const inertia = 0.237 * (1 + 2.84 * compactness + 18.9 * compactness ** 4); // per mass and radius^2
  return Math.min(2 * inertia * radius ** 2 * turning, 0.7);
}

/** What the settings ask for. A star that is too small becomes a black hole. */
export function build(body, { spin, radius }) {
  if (!body.star) return new Hole(Math.min(spin, FASTEST));
  const size = radius / body.km;
  const turning = 2 * Math.PI * body.turns * body.seconds;
  const collapsed = size < MOST_COMPACT;
  return new Hole(spinOfStar(Math.max(size, MOST_COMPACT), turning), collapsed ? null : { radius: size, turning });
}

export const COLLAPSE_SAMPLES = 64;

/** Radius over time of a star that falls in freely, from `radius` until it is just past its horizon. */
export function collapse(radius) {
  const still = new Hole();
  const { steps, crossing } = still.fall([0, 0, radius], [0, 0, 0]);
  const step = (crossing.T + 0.2) / (COLLAPSE_SAMPLES - 1);
  const radii = atTimes(steps, Array.from({ length: COLLAPSE_SAMPLES }, (_, i) => i * step)).map(({ u }) => 1 / u);
  return { from: radius, radii: new Float32Array(radii), step, crossing: crossing.T };
}
