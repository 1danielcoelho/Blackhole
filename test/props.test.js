import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_FALLING, ORBITERS, Props, SAMPLES, lapAt, lightDelay, orbiterRate } from '../src/props.js';

test('whatever is dropped falls in, in reasonable time', () => {
  for (const height of [0, 0.5, 1]) {
    for (const push of [0, 0.25, 0.5, 0.75, 1]) {
      for (const [heading, r, sideways] of [[0, 0, 1], [0.3, 1, 1], [0.7, 0.5, 0.5], [0.9, 1, 0]]) {
        const values = [height, 0.4, heading, r, push, sideways];
        const props = new Props();
        const { path: { duration }, crossing } = props.drop(0, () => 0, () => values.shift());
        assert.ok(duration < 250, `takes ${duration}`);
        assert.ok(Math.abs(Math.hypot(...crossing.position) - 1) < 1e-3);
        assert.ok(props.paths.every(Number.isFinite));
      }
    }
  }
});

test('stored rates match the stored distances and angles', () => {
  const props = new Props();
  const { path } = props.release({
    look: 1, size: 0.4, r: 9, up: [0, 0.6, 0.8], side: [1, 0, 0], outward: 0.02, sideways: 0.15,
  });
  for (const [index, { duration }] of [...ORBITERS.map((o) => o.path), path].entries()) {
    const at = (row, i, k) => props.paths[4 * ((3 * index + row) * SAMPLES + i) + k];
    for (const i of [100, 500, 800]) {
      for (let k = 0; k < 3; k++) {
        const slope = (at(0, i + 1, k) - at(0, i - 1, k)) / ((2 * duration) / (SAMPLES - 1));
        assert.ok(Math.abs(slope - at(1, i, k)) < 3e-3);
      }
    }
  }
});

test('an orbit goes on smoothly from one lap to the next', () => {
  for (const o of ORBITERS) {
    const next = o.start + 3 * o.path.duration;
    const [a, b] = [lapAt(o, next - 1e-6), lapAt(o, next + 1e-6)];
    assert.ok(Math.abs(Math.sin(a.angle + o.path.end.angle - b.angle)) < 1e-9);
    assert.ok(Math.abs(a.tau + o.path.end.tau - b.tau) < 1e-9);
    assert.ok(Math.abs(orbiterRate(o, next - 1e-6) - orbiterRate(o, next + 1e-6)) < 1e-4);
  }
});

test('the oldest one makes room when there are too many', () => {
  const props = new Props();
  for (let i = 0; i < MAX_FALLING + 1; i++) props.drop(1, () => 0);
  assert.equal(props.falling.length, MAX_FALLING);
});

test('light takes longer from the other side, and longer than in flat space', () => {
  const camera = [0, 0, 20];
  assert.ok(lightDelay([0, 0, -10], camera) > lightDelay([0, 0, 10], camera));
  // Straight out, compared with the exact time
  const exact = 20 - 10 + 2 * Math.log(19 / 9);
  assert.ok(Math.abs(lightDelay([0, 0, 10], camera) - exact) < 0.2);
});
