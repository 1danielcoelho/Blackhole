import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fall, heightAbove, hoverRate, lap, orbitSpeed } from '../src/physics.js';

const near = (a, b, tolerance) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);

test('a fall from rest takes as long as the textbook cycloid', () => {
  const [from, to] = [10, 1];
  const eta = Math.acos((2 * to) / from - 1);
  near(fall(from, 0, 0, 16).crossing.tau, 0.5 * from ** 1.5 * (eta + Math.sin(eta)), 1e-3);
});

test('energy is conserved along a fall that also goes around', () => {
  const { E, L, samples } = fall(10, 0.03, 0.17, 400);
  near(samples[0].r, 10, 1e-9);
  for (const { r, vr, rate } of samples) {
    if (r < 1) break; // nobody sees the rest
    near((vr / rate) ** 2 + (1 - 1 / r) * (1 + (L / r) ** 2), E * E, 1e-3);
  }
});

test('clocks near the hole are slower', () => near(hoverRate(4 / 3), 0.5, 1e-12));

test('an almost round orbit has the known period, clock rate and precession', () => {
  const r = 9;
  const { end, duration } = lap(r - 0.01, r + 0.01, 100);
  near(end.angle, (2 * Math.PI) / Math.sqrt(1 - 3 / r), 1e-3);
  near(end.angle / duration, orbitSpeed(r), 1e-6);
  near(end.tau / duration, Math.sqrt(1 - 1.5 / r), 1e-5);
});

test('an orbit stays between its two distances, and ends as it began', () => {
  const { samples, outline, end } = lap(6, 12, 1000);
  const distances = samples.map((s) => s.r);
  near(Math.min(...distances), 6, 1e-4);
  near(Math.max(...distances), 12, 1e-3);
  near(end.r, 6, 1e-4);
  near(outline.at(-1).T, end.T, 1e-6);
});

test('the distance to the horizon is the sum of what rulers in between measure', () => {
  let sum = 0;
  for (let r = 4.0005; r < 20; r += 0.001) sum += 0.001 / hoverRate(r);
  near(heightAbove(20) - heightAbove(4), sum, 1e-4);
});
