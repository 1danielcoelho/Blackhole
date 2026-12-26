import { Camera, control } from './camera.js';
import { hoverRate, timeOffset } from './physics.js';
import { CLOCK, LOOKS, Props, lightDelay } from './props.js';
import { UI } from './ui.js';
import { View } from './view.js';

const canvas = document.getElementById('view');
const phone = matchMedia('(pointer: coarse)').matches;
const camera = new Camera();
const view = new View(canvas, { fineness: phone ? 1.6 : 1 });
const ui = new UI((settings) => view.resize(settings.fov));
addEventListener('resize', () => view.resize());
control(canvas, camera);

const props = new Props();
let far = 0; // what a clock far away from the hole says
let own = 0; // what a clock at the camera says

// --- Dropping things ------------------------------------------------------------------------

const delay = (from) => (ui.settings.effects.delay ? lightDelay(from, camera.position()) : 0);
let next = Math.floor(LOOKS * Math.random());
const dropBall = () => props.drop(1 + (next++ % LOOKS), delay);
const dropClock = () => props.drop(CLOCK, delay);
document.getElementById('drop-ball').addEventListener('click', dropBall);
document.getElementById('drop-clock').addEventListener('click', dropClock);
document.getElementById('clear').addEventListener('click', () => props.clear());
addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'b') dropBall();
  if (e.key === 'c') dropClock();
});

// --- Loop -----------------------------------------------------------------------------------

function advance(dt) {
  const { effects, speed } = ui.settings;
  camera.update(dt);
  // Time passes at the normal pace for us. Deep down, that means the rest of the world hurries.
  own += dt * speed;
  far += (dt * speed) / (effects.dilation ? hoverRate(camera.distance) : 1);
  props.update(far + timeOffset(camera.distance));
}

function draw() {
  view.setScene(camera, props, props.T, far, ui.settings);
  view.draw(ui.settings);
  ui.updateHud(camera.distance, own);
}

let last = performance.now();
view.renderer.setAnimationLoop(() => {
  const now = performance.now();
  const elapsed = (now - last) / 1000;
  last = now;
  advance(Math.min(elapsed, 0.1)); // nothing leaps ahead after a stall
  view.keepPace(elapsed);
  draw();
});

// For trying things out from the console, and for test/check/shoot.js
window.blackhole = { camera, props, ui, view, advance, draw };
