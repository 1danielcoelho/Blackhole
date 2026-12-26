// Takes pictures of the real page. Usage: node test/check/shoot.js [parts of names]
// They go to test/check/out/.

import { mkdirSync, writeFileSync } from 'node:fs';
import { openPage } from './browser.js';

const set = (id, value) => `document.getElementById('${id}').${typeof value === 'boolean' ? 'checked' : 'value'} = ${value};`;
const SHOTS = {
  default: '',
  above: 'camera.toPitch = 0.9;',
  edge: 'camera.toPitch = 0.02; camera.toDistance = 14;',
  close: 'camera.toPitch = 0.25; camera.toDistance = 7;',
  grid: set('disk', false) + set('grid', true),
  gridAbove: set('disk', false) + set('grid', true) + 'camera.toPitch = 1.2;',
  flat: set('disk', false) + set('grid', true) + set('bend', false),
  sky: set('disk', false) + set('skyGrid', true) + set('horizon', true),
  horizonFlat: set('horizon', true) + set('bend', false),
  orbits: set('disk', false),
  orbitsAbove: set('disk', false) + 'camera.toPitch = 1.3; camera.toDistance = 40;',
  orbitsFlat: set('disk', false) + set('bend', false),
  far: 'camera.toDistance = 80;',
  tempered: set('temperature', 6000),
  hot: set('temperature', 15000),
  cool: set('temperature', 3500),
  noBeaming: set('beaming', false) + set('shift', false),
};
const FALL = `
  camera.toDistance = 15; camera.toPitch = 0.3;`;
const RELEASE = `
  const s = Math.sin, c = Math.cos;
  [0, 1, 2, 3, 4].forEach((i) => {
    const a = camera.yaw + 0.2 + 1.2 * (i - 2), h = 0.5;
    props.release({ look: i % 5, size: 0.45, r: 8, up: [c(h) * s(a), s(h), c(h) * c(a)], side: [c(a), 0, -s(a)],
      outward: 0, sideways: 0.02 * i });
  });`;
for (const time of [10, 28, 36, 40, 60]) SHOTS[`fall${time}`] = { setUp: FALL + set('disk', false), after: RELEASE, time };
for (const time of [40, 100]) {
  SHOTS[`frozen${time}`] = {
    setUp: FALL + set('disk', false) + set('shift', false) + set('beaming', false), after: RELEASE, time,
  };
}

const out = new URL('out/', import.meta.url);
mkdirSync(out, { recursive: true });
const wanted = process.argv.slice(2);
const names = Object.keys(SHOTS).filter((name) => !wanted.length || wanted.some((part) => name.includes(part)));

async function shoot(name) {
  const shot = typeof SHOTS[name] === 'string' ? { setUp: SHOTS[name], after: '', time: 5 } : SHOTS[name];
  const page = await openPage('index.html', 'window.blackhole && blackhole.view.trace.uniforms.uMilkyWay.value.image?.complete');
  try {
    await page.evaluate(`(() => {
      const { camera, props, ui, view, advance, draw } = blackhole;
      view.renderer.setAnimationLoop(null);
      ${shot.setUp}
      ui.read();
      for (let i = 0; i < 40; i++) advance(0.1);
      ${shot.after}
      const steps = Math.ceil(${shot.time} / 0.5);
      for (let i = 0; i < steps; i++) advance(${shot.time} / steps / ui.settings.speed);
      draw();
    })()`);
    const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(new URL(`${name}.png`, out), Buffer.from(data, 'base64'));
    console.log(name, page.messages.join('\n').slice(0, 3000));
  } finally {
    await page.close();
  }
}

// A few at a time
await Promise.all(Array.from({ length: 4 }, async () => {
  while (names.length) await shoot(names.shift());
}));
