// What can be in the center. The equations know only one length, the radius of the horizon of
// a black hole that doesn't spin. What it is in km, and how long light takes for it, follows from
// the mass: both grow with it, and everything else looks the same.

import { FASTEST, Hole, atTimes } from './physics.js';

const LIGHT = 299792.458; // km/s
const HORIZON = 2.95325; // km per mass of the sun
export const MOST_COMPACT = 1.125; // No star can hold itself up if it is smaller (Buchdahl 1959)

/** `km` and `seconds` are the units of length and time, `turns` per second, `distance` of the camera. */
const scale = (suns) => ({ suns, km: HORIZON * suns, seconds: (HORIZON * suns) / LIGHT });
const star = { star: true, ...scale(1.4), distance: 19 };
export const BODIES = {
  // With this mass, Jupiter is a good size
  hole: { star: false, ...scale(26300), distance: 28, tilt: 0 },
  neutron: { ...star, tilt: 0.9 },
  // The magnetic poles of this one are far from the axis, so a beam sweeps over the camera
  pulsar: { ...star, tilt: 1.35 },
  magnetar: { ...star, tilt: 0.5 },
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
export function build(body, { spin, turns, radius }) {
  if (!body.star) return new Hole(Math.min(spin, FASTEST));
  const size = radius / body.km;
  const turning = 2 * Math.PI * turns * body.seconds;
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
