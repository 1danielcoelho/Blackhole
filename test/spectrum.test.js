import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OCTAVES, PER_OCTAVE, WHITE, blackbody, buildLookup } from '../src/spectrum.js';

const { width, data } = buildLookup();
const read = (row, g) => {
  const at = 4 * (row * width + Math.round((Math.log2(g) + OCTAVES) * PER_OCTAVE));
  return [...data.slice(at, at + 3)];
};

test('the three paints together are white, and stay a black body when shifted', () => {
  for (const g of [0.5, 1, 2]) {
    const all = [0, 1, 2].map((k) => read(0, g)[k] + read(1, g)[k] + read(2, g)[k]);
    const expected = blackbody(g * WHITE).map((v) => v / g ** 4);
    all.forEach((v, k) => assert.ok(Math.abs(v - expected[k]) < 1e-4 * Math.max(1, expected[k])));
  }
});

test('black bodies get redder as they cool, and dark in the end', () => {
  const [hot, cool] = [blackbody(9000), blackbody(3000)];
  assert.ok(hot[2] > hot[0] && cool[0] > cool[2]);
  assert.ok(Math.max(...blackbody(500)) < 1e-12);
});
