// Compares the shader, running in a real browser, with independent calculations. Then measures
// its speed. Usage: npm run check (needs Chrome and a GPU)

import { FARTHEST, NEAREST } from '../../src/camera.js';
import { fall, hoverRate, lookBack } from '../../src/physics.js';
import { CLOCK, ORBITERS, SAMPLES, lapAt } from '../../src/props.js';
import { openPage } from './browser.js';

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

const { evaluate, close, messages } = await openPage('test/check/page.html', 'typeof window.measure === "function"');
const capture = (options) => evaluate(`capture(${JSON.stringify(options)})`);
try {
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
  const path = fall(start, 0, 0, 20000);
  const seen = { g: 0, tau: 0 };
  const fades = [];
  for (const T of [25, 40, 50, 55, 60, 65, 75, 90, 120]) {
    const pixels = await capture({
      distance, fov: 0.02, width: 4, height: 4, T,
      drop: { look: 1, size: 0.01, r: start, up: [0, 0, 1], side: [1, 0, 0], outward: 0, sideways: 0 },
    });
    const [g, tau, , id] = pixels.slice(4 * 2);
    // The light we see now left when (distance - r) + 2 ln((distance - 1) / (r - 1)) = T - T'
    let [low, high] = [0, path.crossing.T];
    const state = (when) => {
      const x = (when / path.duration) * (path.samples.length - 1);
      const [a, b] = [path.samples[Math.floor(x)], path.samples[Math.floor(x) + 1]];
      const s = x % 1;
      return { r: a.r + s * (b.r - a.r), tau: a.tau + s * (b.tau - a.tau) };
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
    if (id !== 100 + ORBITERS.length) { report(`falling sphere visible at ${T}`, 1, 0); continue; }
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
      distance: from, fov: 0.02, width: 4, height: 4, T: 30 + lookBack(from, { delay: true, bend: true }),
      drop: { look: 1, size: 0.01, r: start, up: [0, 0, 1], side: [1, 0, 0], outward: 0, sideways: 0 },
    });
    shown.push(pixels[4 * 2 + 1]);
  }
  report('time that passes by zooming', Math.max(...shown) - Math.min(...shown), 0.05, ' s');

  // --- The orbiting clock seen from straight above where it is ---
  const clock = ORBITERS.find((o) => o.look === CLOCK);
  const worst = { rate: 0, tau: 0 };
  for (const part of [0, 0.21, 0.5, 0.8, 1.3]) { // of a lap
    const T = clock.start + (100 + part) * clock.path.duration;
    const { since, angle, tau } = lapAt(clock, T);
    const now = clock.path.samples[Math.round((since / clock.path.duration) * (SAMPLES - 1))];
    const [c, s] = [Math.cos(angle + now.angle), Math.sin(angle + now.angle)];
    const up = clock.x.map((v, i) => v * c + clock.z[i] * s);
    const pixels = await capture({
      distance: 20, fov: 0.02, width: 4, height: 4, off: ['delay', 'bend'], show: ['orbiters'],
      yaw: Math.atan2(up[0], up[2]), pitch: Math.asin(up[1]), T,
    });
    const [g, reads, , id] = pixels.slice(4 * 2);
    if (id !== 100 + ORBITERS.indexOf(clock)) { report(`orbiting clock visible at ${part}`, 1, 0); continue; }
    // Light going straight up keeps E = 1 far away, and here has k^r = 1
    const f = 1 - 1 / now.r;
    const vr = Math.sign(now.vr) * Math.sqrt(Math.max(clock.path.E ** 2 - f * (1 + (clock.path.L / now.r) ** 2), 0));
    const expected = f / (clock.path.E - vr) / hoverRate(20);
    worst.rate = Math.max(worst.rate, Math.abs(g / expected - 1));
    worst.tau = Math.max(worst.tau, Math.abs(reads - (tau + now.tau) % 43200));
  }
  report('redshift of the orbiting clock', 100 * worst.rate, 1, ' %');
  report('its time', worst.tau, 0.5, ' s');

  // --- Speed ---
  const everything = ['disk', 'stars', 'orbiters', 'trails', 'glare'];
  for (const [name, options] of Object.entries({
    'normal view, 1080p': { distance: 28, pitch: 0.17, width: 1920, height: 1080 },
    'normal view, 4K': { distance: 28, pitch: 0.17, width: 3840, height: 2160 },
    'from far away, 4K': { distance: FARTHEST, pitch: 0.17, width: 3840, height: 2160 },
    'inside the disk, 4K': { distance: 12, pitch: 0.05, width: 3840, height: 2160 },
    'with 8 falling, 4K': { distance: 28, pitch: 0.17, width: 3840, height: 2160, drops: 8 },
  })) {
    const time = await evaluate(`measure(${JSON.stringify({ fov: 60, show: everything, ...options })})`);
    console.log(`     ${name}: ${time.toFixed(1)} ms per frame`);
  }
  if (messages.length) console.log(messages.join('\n').slice(0, 2000));
} finally {
  await close();
}
process.exit(failures ? 1 : 0);
