// Compares the shader, running in a real browser, with independent calculations. Then measures
// its speed. Usage: npm run check [accuracy | speed] (needs Chrome and a GPU)

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { BODIES, build } from '../../src/bodies.js';
import { FARTHEST, NEAREST } from '../../src/camera.js';
import { FASTEST, Hole, atTimes } from '../../src/physics.js';
import { ORBITING, Props } from '../../src/props.js';
import { arriving, frequency, radius, step, trace } from '../reference.js';
import { openPage } from './browser.js';

const still = new Hole(0);
const hoverRate = (r) => still.hoverRate([0, 0, r]);
const SPINS = [0, 0.7, FASTEST];
const STARS = [ // turns per second, and radius in km
  [0, 12], [716, 12], [300, 16], [0, 5],
];
const [part, toCheck, size] = process.argv.slice(2);
let failures = 0;
function report(what, error, limit, unit = '') {
  const ok = error <= limit;
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: off by at most ${error.toPrecision(2)}${unit} (limit ${limit}${unit})`);
}

/**
 * Follows light in a completely different way than the shader does: 1/r as a function of the
 * angle around the hole, u'' = 1.5 u^2 - u. `angle` is between the ray and straight outward.
 * Returns the direction it leaves in, or null if it falls in.
 */
function follow(r, angle) {
  let [u, w, swept] = [1 / r, -(hoverRate(r) / Math.tan(angle)) / r, 0];
  const h = 2e-4;
  const bend = (x) => 1.5 * x * x - x;
  while (swept < 60) {
    const [a1, b1] = [w, bend(u)];
    const [a2, b2] = [w + (h / 2) * b1, bend(u + (h / 2) * a1)];
    const [a3, b3] = [w + (h / 2) * b2, bend(u + (h / 2) * a2)];
    const [a4, b4] = [w + h * b3, bend(u + h * a3)];
    const next = u + (h / 6) * (a1 + 2 * a2 + 2 * a3 + a4);
    if (next <= 0) return swept + (h * u) / (u - next);
    u = next;
    w += (h / 6) * (b1 + 2 * b2 + 2 * b3 + b4);
    swept += h;
    if (u >= 1) return null;
  }
  return null;
}

// The reference is slow, so the parts that check accuracy run at the same time
if (!part || part === 'accuracy') {
  const parts = [['basics'], ...SPINS.map((spin) => ['spin', spin]), ...[0.5, 0.95].map((spin) => ['frozen', spin]), ...STARS.map((star) => ['star', ...star])];
  const codes = await Promise.all(parts.map((args) => new Promise((done) => {
    spawn(process.execPath, [fileURLToPath(import.meta.url), ...args], { stdio: 'inherit' }).on('exit', done);
  })));
  failures = codes.filter((code) => code !== 0).length;
  if (part || failures) process.exit(failures ? 1 : 0);
}

const { evaluate, close, messages } = await openPage('test/check/page.html', 'typeof window.measure === "function"');
const capture = (options) => evaluate(`capture(${JSON.stringify(options)})`);
const DROP = { look: 1, size: 0.01, place: [0, 0, 8], velocity: [0, 0, 0] };

async function checkBasics() {
  // --- Bending ---
  for (const distance of [4, 28]) {
    const options = { distance, fov: 90, width: 400, height: 400 };
    const pixels = await capture(options);
    const pixelAngle = 2 / 400;
    let [worst, wrong, near] = [0, 0, 0];
    for (let column = 200; column < 400; column++) {
      // The middle row, with the camera on the z axis looking at the hole
      const [x, y] = [(column + 0.5) / 200 - 1, 0.5 / 200];
      const out = Math.hypot(x, y);
      const leaves = follow(distance, Math.PI - Math.atan(out));
      const at = 4 * column;
      const [dx, dy, dz, escaped] = pixels.slice(at, at + 4);
      if ((leaves === null) !== escaped < 0) wrong++;
      if (leaves === null || escaped < 0) continue;
      if (leaves > 5) { near++; continue; } // close to the photon ring everything changes within a pixel
      const angle = Math.atan2((dx * x + dy * y) / out, dz);
      worst = Math.max(worst, Math.abs(((angle - leaves + 3 * Math.PI) % (2 * Math.PI)) - Math.PI));
    }
    report(`bending seen from ${distance}`, worst / pixelAngle, 1, ' pixels of 1/200 rad');
    report(`edge of the shadow from ${distance}`, wrong, 1, ' pixels');
  }

  // --- Something falling straight away from the camera, all the way to the horizon ---
  const [start, distance] = [8, 15];
  const fall = still.fall([0, 0, start], [0, 0, 0]);
  const path = { E: fall.path.E, crossing: fall.crossing };
  const seen = { g: 0, tau: 0 };
  const fades = [];
  for (const T of [25, 40, 50, 55, 60, 65, 75, 90, 120]) {
    const pixels = await capture({
      distance, fov: 0.02, width: 4, height: 4, ahead: T, drop: DROP,
    });
    const [g, tau, , id] = pixels.slice(4 * 2);
    // The light we see now left when (distance - r) + 2 ln((distance - 1) / (r - 1)) = T - T'
    let [low, high] = [0, path.crossing.T];
    const state = (when) => {
      const { u, tau } = atTimes(fall.steps, [when])[0];
      return { r: 1 / u, tau };
    };
    for (let i = 0; i < 80; i++) {
      const middle = (low + high) / 2;
      const { r } = state(middle);
      if (r > 1 && middle + distance - r + 2 * Math.log((distance - 1) / (r - 1)) < T) low = middle;
      else high = middle;
    }
    const expected = state(low);
    const height = Math.exp((low - T + distance - 1) / 2) * (distance - 1); // exact close to the horizon
    const f = low > path.crossing.T - 1e-3 ? height : 1 - 1 / expected.r;
    const speed = Math.sqrt(Math.max(path.E ** 2 - (1 - 1 / expected.r), 0));
    const expectedG = f / ((path.E + speed) * hoverRate(distance));
    if (id !== 100 + ORBITING) { report(`falling sphere visible at ${T}`, 1, 0); continue; }
    seen.g = Math.max(seen.g, Math.abs(Math.log(g / expectedG)));
    seen.tau = Math.max(seen.tau, Math.abs(tau - expected.tau));
    fades.push([T, g]);
  }
  report('redshift of something falling in', 100 * seen.g, 3, ' %');
  report('its clock', seen.tau, 0.05, ' s');
  const [[T1, g1], [T2, g2]] = fades.slice(-2);
  report('rate at which it fades', Math.abs(Math.log(g1 / g2) / (T2 - T1) - 0.5), 0.001, ' per s');

  // --- Zooming must not show an earlier or later moment ---
  const shown = [];
  for (const from of [NEAREST + 8, 20, 40, FARTHEST]) {
    const pixels = await capture({
      distance: from, fov: 0.02, width: 4, height: 4, drop: DROP,
      ahead: 30 + still.lookBack([0, 0, from], { delay: true, bend: true }),
    });
    shown.push(pixels[4 * 2 + 1]);
  }
  report('time that passes by zooming', Math.max(...shown) - Math.min(...shown), 0.05, ' s');
}

async function checkSpin(spin) {
  // --- With spin, a row of pixels at a time, against the reference ---
  const push = { look: 1, size: 0.6, place: [0.5, 1, 7], velocity: [0.1, 0, 0] };
  const hole = new Hole(spin);
  const worst = { sky: 0, spot: 0, shape: 0, shift: 0, dim: 0, clock: 0 };
  let [wrong, spheres, fallen] = [0, 0, 0];
  for (const [distance, pitch, seen] of [[14, 0.3, 30], [14, 0.3, 60], [28, -0.6, 35]]) {
    const [width, fov] = [160, distance < 20 ? 60 : 30];
    const camera = [0, distance * Math.sin(pitch), distance * Math.cos(pitch)];
    const ahead = hole.lookBack(camera, { delay: true, bend: true });
    const pixels = await capture({ distance, pitch, fov, width, height: width, spin, drop: push, seen, ahead });
    const props = new Props();
    props.enter(hole);
    const { path, steps, crossing } = hole.fall(push.place, push.velocity);
    for (let column = 1; column < width; column += 3) {
      const [value, second, T, kind] = pixels.slice(4 * column, 4 * column + 4);
      const tangent = Math.tan((fov * Math.PI) / 360);
      const [x, y] = [((2 * column + 1) / width - 1) * tangent, tangent / width];
      const [c, s, l] = [Math.cos(pitch), Math.sin(pitch), Math.hypot(x, y, 1)];
      const light = arriving(camera, [x / l, (y * c - s) / l, (-y * s - c) / l], hole.a);
      if (kind === 1) { // reached the sky
        const end = trace(light, hole.a, ({ x }) => Math.hypot(...x) > 3000 || radius(x, hole.a) < hole.outer + 0.003);
        if (Math.hypot(...end.x) < 3000) { wrong++; continue; }
        // What is left of the bending out there gets smaller with the distance
        const d = end.p.map((v) => -v / Math.hypot(...end.p));
        worst.sky = Math.max(worst.sky, Math.hypot(d[0] - value, d[1] - second, d[2] - T));
      } else if (kind < 0) { // fell in
        const end = trace(light, hole.a, ({ x }) => Math.hypot(...x) > 100 || radius(x, hole.a) < hole.outer + 0.003, 0.004);
        if (Math.hypot(...end.x) > 90) { wrong++; continue; }
      } else {
        // Where the ray is at that time, seen from the sphere, and what frequency it has there
        const when = T + ahead + seen; // since the release, which was at T = 0
        const i = kind - 100;
        if (i !== ORBITING) continue; // those started long ago
        const end = trace(light, hole.a, ({ x, T: now }) => now < T || radius(x, hole.a) - hole.outer < 1e-7, 0.002);
        // Too close to the horizon for the reference
        if (radius(end.x, hole.a) - hole.outer < 1e-6) continue;
        spheres++;
        if (when > crossing.T) fallen++;
        let at = hole.whereabouts(path, atTimes(steps, [Math.min(when, crossing.T)])[0]);
        if (when > crossing.T) { // the shader goes on straight from there
          const past = when - crossing.T;
          at = { ...at, x: at.x.map((c, i) => c + past * at.v[i]), tau: at.tau + past * at.rate };
        }
        const v = at.v.map((c) => c / at.rate);
        const measured = frequency(end, 1 / at.rate, v, hole.a);
        // The light of the last bits is too dim to see (0.05 ** 4), and changes a lot within a step
        const dim = value < 0.05 ? 'dim' : 'shift';
        if (value > 1e-25) worst[dim] = Math.max(worst[dim], Math.abs(value * measured - 1));
        worst.clock = Math.max(worst.clock, Math.abs(second - at.tau));
        // Length contraction makes it smaller in our coordinates, never larger
        const away = Math.hypot(...end.x.map((c, i) => c - at.x[i]));
        worst.shape = Math.max(worst.shape, away / push.size);
      }
    }
  }
  const name = `with ${100 * spin}% spin`;
  report(`shadow ${name}`, wrong, 1, ' pixels');
  report(`direction of the sky ${name}`, worst.sky, 0.003, ' rad');
  report(`frequency on ${spheres} pixels of a sphere ${name}, ${fallen} of them past the horizon`, 100 * worst.shift, 5, ' %');
  report(`frequency where it is almost black ${name}`, 100 * worst.dim, 25, ' %');
  report(`its clock ${name}`, worst.clock, 0.05, ' s');
  report(`its size ${name}`, worst.shape, 1.02, ' times its radius');
}

async function checkFrozen(spin) {
  // --- What fell in only goes around with the horizon, so after each turn it looks the same ---
  // At first the shader still finds it above the horizon, and later at the horizon itself
  const hole = new Hole(spin);
  const turn = (2 * Math.PI) / hole.turning;
  const width = 300;
  const [clocks, moments] = [[], []];
  let worst = 0;
  for (const [place, pitch] of [[[3, 0.8, 4], 0.3], [[-3, 1.2, 4], 0.1], [[0.5, -1, 5], -0.5]]) {
    const distance = 8;
    const camera = [0, distance * Math.sin(pitch), distance * Math.cos(pitch)];
    const ahead = hole.lookBack(camera, { delay: true, bend: true });
    const drop = { look: 1, size: 0.45, place, velocity: [0, 0, 0] };
    const { crossing } = hole.fall(place, drop.velocity);
    const look = (seen) => capture({ distance, pitch, fov: 40, width, height: width, spin, drop, seen, ahead });
    // Rays get closer to the horizon by a factor of e in this time
    const pace = (2 * hole.outer) / (hole.outer - hole.inner);
    const frozen = crossing.T + 5 * pace;
    for (let phase = 0; phase < 4; phase++) {
      const seen = frozen + (phase / 4) * turn;
      const first = await look(seen);
      for (const turns of [1, 2, 3, 10]) {
        const later = await look(seen + turns * turn);
        let wrong = 0;
        for (let i = 0; i < 4 * width; i += 4) {
          const [was, is] = [first, later].map((pixels) => pixels[i + 3] === 100 + ORBITING);
          if (was !== is) wrong++;
          if (!was || !is) continue;
          clocks.push(Math.abs(first[i + 1] - later[i + 1]));
          moments.push(Math.abs(first[i + 2] - (later[i + 2] + turns * turn)));
        }
        worst = Math.max(worst, wrong);
      }
    }
  }
  const name = `of something frozen, after more turns with ${100 * spin}% spin`;
  report(`outline ${name}`, worst, 8, ` of ${width} pixels`);
  // Right at the outline, everything changes a lot within a pixel
  const most = (errors) => errors.sort((a, b) => a - b)[Math.floor(0.95 * errors.length)] ?? 1;
  report(`clock ${name}, on 95% of ${clocks.length} pixels`, most(clocks), 0.05, ' s');
  report(`moment ${name}`, most(moments), 0.05, ' s');
}

async function checkStar(turns, size) {
  // --- Where on the surface each ray of a few rows ends, and with what frequency ---
  const star = { body: 'crab', turns, radius: size, spin: 0 };
  const hole = build({ ...BODIES.crab, turns }, star);
  const { radius: surface, turning } = hole.star;
  const [width, distance, fov] = [200, 14, 50];
  const errors = { place: [], shift: [] };
  let wrong = 0;
  for (const pitch of [0, 0.25, -0.7]) {
    const camera = [0, distance * Math.sin(pitch), distance * Math.cos(pitch)];
    const pixels = await capture({ distance, pitch, fov, width, height: width, star });
    for (let column = 0; column < width; column++) {
      const [g, nx, ny, kind] = pixels.slice(4 * column, 4 * column + 4);
      if (kind >= 100 && kind < 200) continue; // something in orbit is in front
      const tangent = Math.tan((fov * Math.PI) / 360);
      const [x, y] = [((2 * column + 1) / width - 1) * tangent, tangent / width];
      const [c, s, l] = [Math.cos(pitch), Math.sin(pitch), Math.hypot(x, y, 1)];
      const light = arriving(camera, [x / l, (y * c - s) / l, (-y * s - c) / l], hole.a);
      let before;
      const last = trace(light, hole.a, (next, light) => {
        before = light;
        return radius(next.x, hole.a) < surface || Math.hypot(...next.x) > 100;
      });
      const lands = radius(last.x, hole.a) < surface;
      if (lands !== (kind === 200)) { wrong++; continue; }
      if (!lands) continue;
      let [low, high] = [0, -0.02 * distance]; // find exactly where it lands
      for (let i = 0; i < 40; i++) {
        const middle = (low + high) / 2;
        if (radius(step(before, middle, hole.a).x, hole.a) > surface) low = middle;
        else high = middle;
      }
      const end = step(before, low, hole.a);
      const s2 = surface ** 2 + hole.a ** 2;
      const n = [(surface * end.x[0] - hole.a * end.x[2]) / s2, end.x[1] / surface, (surface * end.x[2] + hole.a * end.x[0]) / s2];
      errors.place.push(Math.hypot(n[0] - nx, n[1] - ny));
      // The surface goes around the y axis
      const v = [turning * end.x[2], 0, -turning * end.x[0]];
      const f = surface ** 3 / (surface ** 4 + hole.a ** 2 * end.x[1] ** 2);
      const along = 1 + n[0] * v[0] + n[2] * v[2];
      const rate = 1 / Math.sqrt(1 - v[0] ** 2 - v[2] ** 2 - f * along ** 2);
      errors.shift.push(Math.abs(g * frequency(end, rate, v.map((c) => c * rate), hole.a) - 1));
    }
  }
  const name = `a star of ${size} km with ${turns} turns per second`;
  report(`outline of ${name}`, wrong, 2, ' pixels');
  // Near the outline, everything changes a lot within a pixel
  const most = (list) => list.sort((a, b) => a - b)[Math.floor(0.97 * list.length)] ?? 1e9;
  report(`places on ${errors.place.length} pixels of ${name}`, most(errors.place), 0.01, ' rad');
  report(`frequency on ${name}`, 100 * most(errors.shift), 0.5, ' %');
}

async function measureSpeed() {
  // --- Speed ---
  const normal = ['disk', 'stars', 'orbiters', 'glare'];
  const everything = [...normal, 'clock', 'trails'];
  for (const [name, options] of Object.entries({
    'normal view, 1080p': { distance: 28, pitch: 0.17, width: 1920, height: 1080 },
    'normal view, 4K': { distance: 28, pitch: 0.17, width: 3840, height: 2160 },
    'with clock and lines, 4K': { distance: 28, pitch: 0.17, width: 3840, height: 2160, show: everything },
    'from far away, 4K': { distance: FARTHEST, pitch: 0.17, width: 3840, height: 2160 },
    'inside the disk, 4K': { distance: 12, pitch: 0.05, width: 3840, height: 2160 },
    'with 8 falling, 4K': { distance: 28, pitch: 0.17, width: 3840, height: 2160, drops: 8, show: everything },
    'with 8 falling and spin, 4K': { distance: 28, pitch: 0.17, width: 3840, height: 2160, drops: 8, spin: 0.95, show: everything },
    'fastest spin, close, 4K': { distance: 8, pitch: 0.17, width: 3840, height: 2160, spin: FASTEST },
    'neutron star, 4K': { distance: 19, pitch: 0.17, width: 3840, height: 2160, star: { body: 'quiet', radius: 12 }, show: ['stars', 'orbiters', 'glare'] },
    'pulsar, 4K': { distance: 19, pitch: 0.17, width: 3840, height: 2160, star: { body: 'crab', radius: 12 }, show: ['stars', 'beams', 'glare'] },
    'magnetar with everything, 4K': { distance: 19, pitch: 0.17, width: 3840, height: 2160, drops: 8, star: { body: 'magnetar', radius: 12 }, show: [...everything, 'field', 'beams'] },
  })) {
    const time = await evaluate(`measure(${JSON.stringify({ fov: 60, show: normal, ...options })})`);
    console.log(`     ${name}: ${time.toFixed(1)} ms per frame`);
  }
}

try {
  if (part === 'basics') await checkBasics();
  else if (part === 'spin') await checkSpin(Number(toCheck));
  else if (part === 'frozen') await checkFrozen(Number(toCheck));
  else if (part === 'star') await checkStar(Number(toCheck), Number(size));
  else await measureSpeed();
  if (messages.length) console.log(messages.join('\n').slice(0, 2000));
} finally {
  await close();
}
process.exit(failures ? 1 : 0);
