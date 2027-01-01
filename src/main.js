import { build, collapse } from './bodies.js';
import { Camera, NEAREST, control } from './camera.js';
import { BALL_TO_DROP, CLOCK_TO_DROP, Props, lightDelay, thingsNear } from './props.js';
import { Pulses } from './sound.js';
import { UI } from './ui.js';
import { View } from './view.js';

const canvas = document.getElementById('view');
const phone = matchMedia('(pointer: coarse)').matches;
const camera = new Camera();
const view = new View(canvas, { fineness: phone ? 1.6 : 1 });
const ui = new UI();
view.resize();
addEventListener('resize', () => view.resize());
control(canvas, camera);

const props = new Props();

// --- Dropping things ------------------------------------------------------------------------

const delay = (from) => (ui.settings.effects.delay ? lightDelay(from, camera.position()) : 0);
let next = 0;
const drop = (thing) => {
  ui.slowDown();
  props.drop(thing, delay, Math.random, camera.position());
};
const dropBall = () => drop(BALL_TO_DROP);
const dropClock = () => drop(CLOCK_TO_DROP);
const dropThing = () => {
  const things = thingsNear(ui.settings.body);
  drop(things[next++ % things.length]);
};
document.getElementById('drop-ball').addEventListener('click', dropBall);
document.getElementById('drop-clock').addEventListener('click', dropClock);
document.getElementById('drop-thing').addEventListener('click', dropThing);
document.getElementById('clear').addEventListener('click', () => props.clear());
addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('select')) return;
  if (e.key === 'b') dropBall();
  if (e.key === 'c') dropClock();
  if (e.key === 'p') dropThing();
});

// --- What is in the center --------------------------------------------------------------------

const LINGER = 6; // seconds for which an impact is worth watching
let built = '';
function rebuild() {
  const { body, spin, radius } = ui.settings;
  const wanted = JSON.stringify(body.star ? [radius] : [spin]);
  if (body === props.body && wanted === built) return;
  if (body.star && !view.starReady) return; // soon
  built = wanted;
  const before = props.hole;
  const hole = build(body, ui.settings);
  if (body !== props.body) {
    props.surround(body, hole);
    camera.toDistance = body.distance;
  } else props.enter(hole);
  if (!body.star || hole.star) props.shrink = null;
  else if (!props.shrink) props.shrink = { start: props.seen, ...collapse(Math.max(before.star?.radius ?? 0, 1.13)) };
  camera.nearest = Math.max(NEAREST, 1.15 * hole.floor + 0.3);
}

// --- Sound ------------------------------------------------------------------------------------

const pulses = new Pulses();
/** One click for each time that the magnetic pole faces us. */
function hum() {
  const { hole, T, seen, turned } = props;
  const { speed, sound } = ui.settings;
  const r = camera.distance;
  const late = ui.settings.effects.delay && hole.star ? r - hole.floor + 2 * Math.log((r - 1) / (hole.floor - 1)) : 0;
  const around = Math.PI / 2 + turned + (T - seen - late) * hole.turning; // the pole is at x
  pulses.update(sound && !!hole.star, (speed * hole.turning) / (2 * Math.PI), (around - camera.yaw) / (2 * Math.PI));
}

// --- Loop -----------------------------------------------------------------------------------

let current = ui.settings; // or still those from before, while a star isn't ready yet

function advance(dt) {
  rebuild();
  if (props.body === ui.settings.body) {
    ui.update(dt, props.falling.some(({ gone }) => gone < LINGER));
    current = ui.settings;
  }
  const { effects, speed } = current;
  camera.update(dt);
  const { hole } = props;
  const place = camera.position();
  // Time passes at the normal pace for us. Deep down, that means the rest of the world hurries.
  const seen = props.seen + (dt * speed) / (effects.dilation ? hole.hoverRate(place) : 1);
  // Light takes longer to get further out, so the camera has to be at a later time there. Else
  // zooming out would show older light, and everything would seem to run backwards.
  props.update(seen, seen + hole.lookBack(place, effects), dt);
}

function draw() {
  view.setScene(camera, props, current);
  view.draw(current);
  ui.updateHud(camera.position(), props);
}

let last = performance.now();
let frames = 0;
view.renderer.setAnimationLoop(() => {
  const now = performance.now();
  const elapsed = (now - last) / 1000;
  last = now;
  advance(Math.min(elapsed, 0.1)); // nothing leaps ahead after a stall
  view.keepPace(elapsed);
  draw();
  hum();
  if (++frames === 10) view.prepareStar();
});

// For trying things out from the console, and for test/check/shoot.js
window.blackhole = { camera, props, ui, view, advance, draw };
