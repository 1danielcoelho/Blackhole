// Takes pictures of the real page. Usage: node test/check/shoot.js [parts of names]
// They go to test/check/out/.

import { mkdirSync, writeFileSync } from 'node:fs';
import { openPage } from './browser.js';

const set = (id, value) => `document.getElementById('${id}').${typeof value === 'boolean' ? 'checked' : 'value'} = ${value};`;
const pick = (body) => `document.getElementById('body').value = '${body}'; document.getElementById('panel').dispatchEvent(new Event('input'));`;
const SHOTS = {
  quiet: pick('quiet'),
  quietPaint: pick('quiet') + set('horizon', true) + set('orbiters', false),
  quietPaintFlat: pick('quiet') + set('horizon', true) + set('orbiters', false) + set('bend', false),
  quietSmall: pick('quiet') + set('orbiters', false) + set('radius', 4.7),
  quietDisk: pick('quiet') + set('disk', true),
  crab: pick('crab'),
  crabAbove: pick('crab') + 'camera.toPitch = 1.2; camera.toDistance = 60;',
  crabReal: pick('crab') + set('slow', 0),
  fastest: pick('fastest'),
  fastestAbove: pick('fastest') + 'camera.toPitch = 1.2; camera.toDistance = 60;',
  fastestReal: pick('fastest') + set('slow', 0),
  magnetar: pick('magnetar'),
  magnetarLines: pick('magnetar') + set('field', true),
  magnetarClose: pick('magnetar') + 'camera.toDistance = 7;',
  lines: set('trails', true) + set('clock', true),
  behind: 'camera.toYaw = 3.5; camera.toPitch = 0.1;',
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
  tempered: set('temperature', Math.log10(6000)),
  hot: set('temperature', Math.log10(15000)),
  real: set('temperature', 6),
  realSpin: set('temperature', 6) + set('spin', 0.95),
  real30: set('temperature', Math.log10(30000)),
  real100: set('temperature', Math.log10(100000)),
  realDark: set('temperature', 6) + set('glare', false),
  coolest: set('temperature', 3),
  cool: set('temperature', Math.log10(3500)),
  spin50: set('spin', 0.5),
  spin90: set('spin', 0.9),
  spinMax: set('spin', 1),
  spinAbove: set('spin', 1) + 'camera.toPitch = 0.9;',
  spinClose: set('spin', 1) + 'camera.toPitch = 0.25; camera.toDistance = 7;',
  spinEdge: set('spin', 1) + 'camera.toPitch = 0.02; camera.toDistance = 14;',
  spinSky: set('spin', 1) + set('disk', false) + set('skyGrid', true) + set('horizon', true),
  spinFlat: set('spin', 1) + set('bend', false) + set('horizon', true),
  spinOrbits: set('spin', 0.95) + set('disk', false) + 'camera.toPitch = 1.3; camera.toDistance = 40;',
  noBeaming: set('beaming', false) + set('shift', false),
};
const FALL = `
  camera.toDistance = 15; camera.toPitch = 0.3;`;
const RELEASE = `
  const s = Math.sin, c = Math.cos;
  [0, 1, 2, 3, 4].forEach((i) => {
    const a = camera.yaw + 0.2 + 1.2 * (i - 2), h = 0.5, fast = 0.02 * i;
    props.release({ look: i, size: [0.45, 0.45, 0.9, 0.45, 0.317][i], place: [8 * c(h) * s(a), 8 * s(h), 8 * c(h) * c(a)],
      velocity: [fast * c(a), 0, -fast * s(a)] });
  });`;
for (const time of [10, 28, 36, 40, 60]) SHOTS[`fall${time}`] = { setUp: FALL + set('disk', false), after: RELEASE, time };
SHOTS.spinFall = { setUp: FALL + set('disk', false) + set('spin', 0.95), after: RELEASE, time: 40 };
SHOTS.spinFrozen = {
  setUp: FALL + set('disk', false) + set('spin', 0.95) + set('shift', false) + set('beaming', false), after: RELEASE, time: 100,
};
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
  const page = await openPage('index.html', '!!window.blackhole');
  try {
    await page.evaluate(`(async () => {
      const { camera, props, ui, view, advance, draw } = blackhole;
      view.renderer.setAnimationLoop(null);
      await view.loaded;
      ui.introduce = () => {};
      if (${shot.setUp.includes("'body'")}) await view.prepareStar();
      ${shot.setUp}
      ui.read();
      for (let i = 0; i < 40; i++) advance(0.1);
      ${shot.after}
      const steps = Math.ceil(${shot.time} / 0.5);
      for (let i = 0; i < steps; i++) advance(${shot.time} / steps / ui.settings.speed);
      for (let i = 0; i < 16; i++) { // that's how many it takes to get rid of the grain
        view.setScene(camera, props, ui.settings);
        view.draw(ui.settings);
      }
      ui.updateHud(camera.position(), props);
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
