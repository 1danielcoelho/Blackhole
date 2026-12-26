import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fall, hoverRate, orbitRate } from '../src/physics.js';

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

test('clocks near the hole are slower, and moving ones more so', () => {
  near(hoverRate(4 / 3), 0.5, 1e-12);
  near(orbitRate(6), Math.sqrt(0.75), 1e-12);
  assert.ok(orbitRate(5) < hoverRate(5));
});
