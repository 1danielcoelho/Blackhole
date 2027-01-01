import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellAt } from '../src/cells.js';
import { Hole } from '../src/physics.js';
import { MAX_FALLING, ORBITING, Props, ROWS, SAMPLES, lightDelay } from '../src/props.js';

const point = (props, row, k) => [...props.paths.slice(4 * (row * SAMPLES + k), 4 * (row * SAMPLES + k) + 4)];
const push = { look: 1, size: 0.4, place: [0, 5.4, 7.2], velocity: [0.15, 0.012, 0.016] };

test('whatever is dropped falls in, in reasonable time', () => {
  for (const spin of [0, 0.998]) {
    const props = new Props();
    props.enter(new Hole(spin));
    for (const height of [0, 0.5, 1]) {
      for (const [heading, r, fast] of [[0, 0, 1], [0.3, 1, 1], [0.7, 0.5, 0.5], [0.9, 1, 0], [0.5, 0, 1]]) {
        const values = [height, 0.4, heading, r, 0.5, fast];
        const { duration, crossing } = props.drop({ look: 0, size: 0.45 }, () => 0, () => values.shift());
        assert.ok(duration < 201, `takes ${duration}`);
        assert.ok(Math.abs(props.hole.radius(crossing.x) - props.hole.outer) < 1e-3);
      }
    }
    assert.ok(props.paths.every(Number.isFinite));
  }
});

test('stored rates match the stored positions and own times', () => {
  const props = new Props();
  props.enter(new Hole(0.9));
  const { duration } = props.release(push);
  for (let i = 0; i <= ORBITING; i++) {
    const step = i < ORBITING ? 1 : duration / (SAMPLES - 1);
    for (const k of [100, 500, 800]) {
      const [a, b] = [point(props, ROWS * i, k - 1), point(props, ROWS * i, k + 1)];
      point(props, ROWS * i + 1, k).forEach((v, c) => assert.ok(Math.abs((b[c] - a[c]) / (2 * step) - v) < 3e-3));
    }
  }
});

test('orbits go on as they were when time passes', () => {
  const [props, other] = [new Props(), new Props()];
  for (let T = 0; T <= 640; T += 32) props.update(T, T);
  other.update(640, 640);
  for (const p of [props, other]) assert.equal(p.orbiting[0].first, 140);
  for (const k of [0, 500, 1000]) {
    const [a, b] = [point(props, 0, k), point(other, 0, k)];
    a.forEach((v, c) => assert.ok(Math.abs(v - b[c]) < 2e-3));
  }
});

test('changing the spin leaves orbiting things about where they were', () => {
  const props = new Props();
  props.update(100, 100);
  const o = props.orbiting[0];
  const place = () => o.hole.whereabouts(o.path, o.stateAt(100)).x;
  const before = place();
  props.enter(new Hole(0.95));
  assert.ok(Math.hypot(...place().map((v, i) => v - before[i])) < 0.6);
});

test('orbits and their lines survive many changes of the spin', () => {
  const props = new Props();
  const lengths = props.orbiting.map((o) => o.half);
  for (let i = 0; i <= 200; i++) props.enter(new Hole(0.9 * Math.abs(Math.sin(i))));
  props.enter(new Hole());
  props.orbiting.forEach((o, i) => {
    assert.ok(Math.abs(o.half - lengths[i]) < 0.5, `${o.half} is not ${lengths[i]}`);
    // Half a lap to each side is at least one full turn
    const [a, b] = [-1, 1].map((side) => o.stateAt(side * o.half));
    const turned = o.steps.filter(({ T }) => T >= a.T && T <= b.T).reduce((sum, s, k, all) => {
      const p = k && all[k - 1].n;
      return p ? sum + Math.hypot(...s.n.map((v, c) => v - p[c])) : 0;
    }, 0);
    assert.ok(turned > 2 * Math.PI, `only ${turned}`);
  });
});

test('a ray is told about all spheres and lines near it', () => {
  const props = new Props();
  props.enter(new Hole(0.95));
  props.update(300, 300);
  props.release(push);
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const near = (x, distance) => {
    const d = [random(), random(), random()];
    return x.map((v, i) => v + (d[i] / Math.hypot(...d)) * distance);
  };
  for (let n = 0; n < 3000; n++) {
    const fall = n % 4 === 3;
    const i = fall ? ORBITING : n % ORBITING;
    const size = (fall ? push : props.orbiting[i]).size;
    const row = ROWS * i;
    // Any place that touches it at the times that matter
    const k = fall ? n % SAMPLES : 300 - props.orbiting[i].first - 80 + (n % 170);
    const x = near(point(props, row, k).slice(0, 3), 0.99 * size);
    if (Math.hypot(...x) < 0.5) continue;
    assert.ok(props.cells[2 * cellAt(x)] & (1 << i), `sphere ${i} is missing at ${x}`);
  }
  const trail = 2 * ORBITING;
  for (let k = 0; k < 60; k++) {
    const x = point(props, ROWS * ORBITING + 2, k).slice(0, 3);
    if (!x.some(Boolean)) break;
    const cell = cellAt(near(x, 0.05));
    assert.ok(props.cells[2 * cell + 1] & (1 << trail));
    const pieces = props.pieces[trail * 32 ** 3 + cell];
    const [first, count] = [pieces >>> 16, pieces & 65535];
    assert.ok(k >= first && k <= first + count, `piece ${k} is missing`);
  }
});

test('the oldest one makes room when there are too many', () => {
  const props = new Props();
  for (let i = 0; i < MAX_FALLING + 1; i++) props.drop({ look: 1, size: 0.45 }, () => 0);
  assert.equal(props.falling.length, MAX_FALLING);
  props.clear();
  assert.ok(props.cells.every((v, i) => (i % 2 ? v < 1 << (2 * ORBITING) : v < 1 << ORBITING)));
});

test('light takes longer from the other side, and longer than in flat space', () => {
  const camera = [0, 0, 20];
  assert.ok(lightDelay([0, 0, -10], camera) > lightDelay([0, 0, 10], camera));
  // Straight out, compared with the exact time
  const exact = 20 - 10 + 2 * Math.log(19 / 9);
  assert.ok(Math.abs(lightDelay([0, 0, 10], camera) - exact) < 0.2);
});
