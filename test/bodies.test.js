import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BODIES, MOST_COMPACT, build, collapse, spinOfStar } from '../src/bodies.js';
import { ORBITING, Props } from '../src/props.js';

const settings = { spin: 0, radius: 12 };

test('a star has a surface where things land', () => {
  for (const body of [BODIES.quiet, BODIES.fastest]) {
    const props = new Props();
    const star = build(body, settings);
    props.surround(body, star);
    const { crossing } = props.drop({ look: 1, size: 0.45 }, () => 0, () => 0.5);
    assert.ok(Math.abs(star.radius(crossing.x) - 12 / body.km) < 1e-3);
    assert.ok(props.paths.every(Number.isFinite));
  }
});

test('the spin of a star is realistic', () => {
  assert.equal(spinOfStar(2.9, 0), 0);
  // Models of the fastest pulsar give about 0.3, if it has 1.4 times the mass of the sun
  const { a } = build(BODIES.fastest, settings);
  assert.ok(2 * a > 0.25 && 2 * a < 0.4, `${2 * a}`);
});

test('a star that is too small becomes a black hole', () => {
  const edge = MOST_COMPACT * BODIES.quiet.km;
  assert.ok(build(BODIES.quiet, { ...settings, radius: edge + 0.01 }).star);
  assert.equal(build(BODIES.quiet, { ...settings, radius: edge - 0.01 }).star, null);
  const { radii, step, crossing } = collapse(1.13);
  assert.ok(Math.abs(radii[0] - 1.13) < 1e-6);
  radii.forEach((r, i) => {
    assert.ok(Number.isFinite(r) && (i === 0 || r <= radii[i - 1]));
    if (i * step < crossing) assert.ok(r > 0.999);
  });
  assert.ok(radii.at(-1) < 1);
});

test('things in orbit wait while time passes too fast to follow them', () => {
  const props = new Props();
  props.surround(BODIES.magnetar, build(BODIES.magnetar, settings));
  const places = () => props.orbiting.map((o) => o.hole.whereabouts(o.path, o.stateAt(props.seen)).x);
  props.update(10, 10);
  const before = places();
  for (let T = 1000; T <= 100000; T += 1000) props.update(T, T);
  assert.ok(props.rushing);
  places().forEach((x, i) => x.forEach((v, c) => assert.ok(Math.abs(v - before[i][c]) < 1e-3)));
  props.update(100001, 100001);
  assert.ok(!props.rushing);
});

test('every body has its own things in orbit, clear of the surface', () => {
  for (const body of Object.values(BODIES)) {
    const props = new Props();
    const hole = build(body, { ...settings, radius: 16 });
    props.surround(body, hole);
    assert.ok(props.orbiting.length <= ORBITING);
    for (const o of props.orbiting) assert.ok(o.nearest - o.size > hole.floor);
    // and nothing is left of what belonged to the one before
    const missing = 2 ** ORBITING - 2 ** props.orbiting.length;
    assert.ok(props.cells.every((bits, i) => i % 2 || !(bits & missing)));
  }
});
