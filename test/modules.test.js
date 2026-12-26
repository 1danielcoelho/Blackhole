import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { EFFECTS, SHOWN } from '../src/ui.js';
import * as shader from '../src/shader.js';

// main.js and view.js need a browser to run, but a syntax error can be caught anywhere
test('every source file parses', () => {
  const source = new URL('../src/', import.meta.url);
  for (const file of readdirSync(source)) {
    execFileSync(process.execPath, ['--check', `src/${file}`], { cwd: new URL('..', source) });
  }
});

test('shader sources are complete', () => {
  for (const [name, source] of Object.entries(shader)) {
    if (!name.endsWith('Fragment')) continue;
    assert.match(source, /void main\(\)/);
    assert.doesNotMatch(source, /undefined|NaN|\[object/);
  }
});

test('every option has its checkbox', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const id of [...EFFECTS, ...SHOWN]) assert.match(page, new RegExp(`id="${id}" type="checkbox"`));
});
