import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hole, atTimes } from '../src/physics.js';
import { lower, step } from './reference.js';

const near = (a, b, tolerance) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);
const still = new Hole(0);
const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

/** The largest distance from the reference along a path given by its states. */
function compare(hole, path, steps, until) {
  const begin = hole.whereabouts(path, steps[0]);
  const lowered = lower(begin.x, 1 / begin.rate, begin.v.map((v) => v / begin.rate), hole.a);
  near(lowered.E, path.E, 1e-9);
  let other = { x: begin.x, T: begin.T, ...lowered };
  let [worst, tau] = [0, begin.tau];
  while (other.T < until) {
    const h = 0.01 * Math.hypot(...other.x);
    other = step(other, h, hole.a);
    tau += h;
    const { x, tau: ours } = hole.whereabouts(path, atTimes(steps, [other.T])[0]);
    worst = Math.max(worst, apart(x, other.x), Math.abs(ours - tau));
  }
  return worst;
}

test('a fall from rest takes as long as the textbook cycloid', () => {
  const eta = Math.acos(2 / 10 - 1);
  near(still.fall([0, 0, 10], [0, 0, 0]).crossing.tau, 0.5 * 10 ** 1.5 * (eta + Math.sin(eta)), 1e-3);
});

test('falls match an independent calculation, with and without spin', () => {
  for (const spin of [0, 0.6, 0.998]) {
    const hole = new Hole(spin);
    for (const [x, v] of [[[3, 5, 6], [0.08, 0.02, -0.05]], [[0, 8, 1], [0.05, 0, 0]], [[9, 0.5, 0], [0, 0, 0.12]]]) {
      const { path, steps, crossing } = hole.fall(x, v);
      const error = compare(hole, path, steps, crossing.T);
      assert.ok(error < 0.01, `off by ${error} with spin ${spin} from ${x}`);
    }
  }
});

test('orbits stay between their limits and match an independent calculation', () => {
  for (const spin of [0, 0.6, 0.998]) {
    const hole = new Hole(spin);
    const path = hole.orbit(6, 12, 0.6);
    const steps = hole.follow(path, hole.onOrbit(path, 6, [1, 0, 0], true, true), ({ T }) => T > 700);
    const places = steps.map((s) => 1 / s.u);
    const heights = steps.map((s) => Math.abs(s.n[1]));
    near(Math.min(...places), 6, 1e-3);
    near(Math.max(...places), 12, 1e-3);
    near(Math.max(...heights), 0.6, 1e-3);
    const error = compare(hole, path, steps, 600);
    assert.ok(error < 0.02, `off by ${error} with spin ${spin}`);
  }
});

test('a state on an orbit can be found again from where it is', () => {
  const hole = new Hole(0.8);
  const path = hole.orbit(6, 12, 0.6);
  const steps = hole.follow(path, hole.onOrbit(path, 6, [1, 0, 0], true, true), ({ T }) => T > 500);
  for (const s of steps.filter((_, i) => i % 97 === 0)) {
    const again = hole.onOrbit(path, 1 / s.u, s.n, s.du < 0, s.dn[1] > 0);
    near(again.du, s.du, 1e-3);
    assert.ok(apart(again.dn, s.dn) < 5e-3);
  }
});

test('an almost round orbit has the known period and clock rate', () => {
  for (const spin of [0, 0.9]) {
    const hole = new Hole(spin);
    const path = hole.orbit(9 - 1e-3, 9 + 1e-3, 1e-4);
    const steps = hole.follow(path, hole.onOrbit(path, 9, [1, 0, 0], true, true), ({ T }) => T > 20);
    const { x, v } = hole.whereabouts(path, steps.at(-1));
    near((x[2] * v[0] - x[0] * v[2]) / (x[0] ** 2 + x[2] ** 2), hole.orbitSpeed(9), 1e-5);
    if (!spin) near(hole.clockRate(path, steps.at(-1)), Math.sqrt(1 - 1.5 / 9), 1e-5);
  }
});

test('the known special radii come out', () => {
  near(still.innermost, 3, 1e-12);
  near(still.outer, 1, 1e-12);
  near(new Hole(0.998).innermost, 1.237 / 2, 1e-3);
  near(new Hole(1).innermost, 0.5, 1e-6);
  near(still.hoverRate([0, 0, 4 / 3]), 0.5, 1e-12);
});

test('friction in the disk matches the integral it comes from', () => {
  for (const spin of [0, 0.9]) {
    const hole = new Hole(spin);
    const circle = (r) => { // energy and angular momentum on a circular orbit
      const w = hole.orbitSpeed(r);
      const rate = 1 / Math.sqrt(1 - (r * r + hole.a ** 2) * w * w - (1 - hole.a * w) ** 2 / r);
      const { E, p } = lower([0, 0, Math.hypot(r, hole.a)], rate, [rate * w * Math.hypot(r, hole.a), 0, 0], hole.a);
      return { w, E, L: p[0] * Math.hypot(r, hole.a) };
    };
    const slope = (key, r) => (circle(r + 1e-4)[key] - circle(r - 1e-4)[key]) / 2e-4;
    const direct = (r) => {
      let sum = 0;
      const h = (r - hole.innermost) / 2000;
      for (let at = hole.innermost + h / 2; at < r; at += h) {
        const { w, E, L } = circle(at);
        sum += (E - w * L) * slope('L', at) * h;
      }
      const { w, E, L } = circle(r);
      return (-slope('w', r) / (r * (E - w * L) ** 2)) * sum;
    };
    near(direct(4) / direct(8), hole.friction(4) / hole.friction(8), 1e-2 * (hole.friction(4) / hole.friction(8)));
  }
});

test('the distance to the horizon is the sum of what rulers in between measure', () => {
  let sum = 0;
  for (let r = 4.0005; r < 20; r += 0.001) sum += 0.001 / still.hoverRate([0, 0, r]);
  near(still.heightAbove([0, 0, 20]) - still.heightAbove([0, 0, 4]), sum, 1e-4);
});
