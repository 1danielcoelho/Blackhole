// The panel with the readouts and the options.

import { BODIES } from './bodies.js';
import { FASTEST } from './physics.js';

const $ = (id) => document.getElementById(id);
export const EFFECTS = ['bend', 'delay', 'dilation', 'shift', 'beaming'];
export const SHOWN = ['disk', 'beams', 'stars', 'orbiters', 'clock', 'trails', 'field', 'grid', 'skyGrid', 'horizon', 'glare'];

const FALLING = -4.15; // speed, as a power of 10, at which things near a star can be followed
const INTRO = [2.5, 4]; // seconds in real time, and then until time has slowed down

// These start out like this for each body, and are then remembered
const OWN = {
  hole: { speed: 1, spin: 0, temperature: 3.3, disk: true, orbiters: true },
  quiet: { slow: FALLING, radius: 12, temperature: 3.4, disk: false, orbiters: true, beams: false },
  crab: { slow: -2.4, radius: 12, temperature: 3.4, disk: false, orbiters: false, beams: true },
  fastest: { slow: -3.75, radius: 12, temperature: 3.4, disk: false, orbiters: false, beams: true },
  magnetar: { slow: 0, radius: 12, temperature: 3.4, disk: false, orbiters: false, beams: false },
};

const percent = (rate) => `${(100 * rate).toFixed(1)}%`;

export class UI {
  constructor() {
    this.settings = { effects: {}, show: {} };
    this.own = structuredClone(OWN);
    this.chosen = {}; // for which bodies the speed has been set by hand
    this.glide = null; // while the speed changes by itself
    this.before = null; // speed to go back to once things have landed
    this.name = 'hole';
    $('body').value = this.name; // browsers remember it when reloading
    this.load();
    $('panel').addEventListener('input', ({ target }) => {
      if (target.id === 'slow') {
        this.glide = null;
        this.before = null;
        this.chosen[this.name] = true;
      }
      const name = $('body').value;
      if (name === this.name) this.read();
      else {
        this.name = name;
        this.load();
        this.introduce();
        this.read();
      }
    });
    const phone = matchMedia('(max-width: 600px), (max-height: 600px)');
    $('options').open = !phone.matches;
    $('view').addEventListener('pointerdown', () => {
      if (phone.matches) $('options').open = false;
    });
    explain($('tip'), () => BODIES[this.name].star);
    this.read();
  }

  /** Set the page up for another body. */
  load() {
    const { star } = BODIES[this.name];
    for (const [id, value] of Object.entries(this.own[this.name])) {
      if (typeof value === 'boolean') $(id).checked = value;
      else $(id).value = value;
    }
    for (const part of document.querySelectorAll('[data-for]')) part.hidden = (part.dataset.for === 'star') !== star;
    $('drop-thing').textContent = star ? 'Drop a moon' : 'Drop a planet';
    $('fact').hidden = !star;
  }

  /** A star is first seen in real time, which then slows down. Else nobody would know how fast they are. */
  introduce() {
    this.arrived = 0;
    this.before = null;
    this.glide = null;
    const { slow } = this.own[this.name];
    if (!slow || this.chosen[this.name]) return;
    this.glide = { wait: INTRO[0], from: 0, to: slow, lasts: INTRO[1], past: 0 };
    $('slow').value = 0;
  }

  /** Things that fall onto a star take less than a millisecond. */
  slowDown() {
    const { slow } = this.own[this.name];
    if (!BODIES[this.name].star || (slow < FALLING + 0.5 && !this.glide)) return;
    this.before ??= this.glide?.to ?? slow;
    this.glide = null;
    $('slow').value = FALLING;
    this.read();
  }

  /** Time passes, in seconds of ours. `busy` is while something is falling. */
  update(dt, busy) {
    if (this.before !== null && !busy) {
      this.glide = { wait: 0, from: $('slow').valueAsNumber, to: this.before, lasts: 3, past: 0 };
      this.before = null;
    }
    const { glide } = this;
    if (!glide) return;
    glide.past += dt;
    const t = Math.max(0, Math.min(1, (glide.past - glide.wait) / glide.lasts));
    $('slow').value = glide.from + (glide.to - glide.from) * t * t * (3 - 2 * t);
    if (t === 1) this.glide = null;
    this.read();
  }

  read() {
    const settings = (this.settings = { effects: {}, show: {} });
    const body = (settings.body = BODIES[this.name]);
    const own = this.own[this.name];
    for (const id of Object.keys(own)) own[id] = typeof own[id] === 'boolean' ? $(id).checked : $(id).valueAsNumber;
    for (const name of EFFECTS) settings.effects[name] = $(name).checked;
    for (const name of SHOWN) settings.show[name] = $(name).checked;
    const slow = $('slow').valueAsNumber;
    const real = body.star ? (slow < -5.001 ? 0 : 10 ** slow) : $('speed').valueAsNumber;
    settings.speed = real / body.seconds; // T per second
    settings.sound = $('sound').checked;
    settings.radius = $('radius').valueAsNumber;
    settings.spin = Math.min($('spin').valueAsNumber, FASTEST);
    settings.temperature = Number((10 ** $('temperature').valueAsNumber).toPrecision(2));
    $('speed-value').textContent = real === 0 ? 'paused' : `${real}×`;
    const round = (v) => Number(v.toPrecision(2)).toLocaleString('en');
    $('slow-value').textContent = real === 0 ? 'paused' : real === 1 ? 'real time' : `${round(1 / real)}× slower`;
    $('radius-value').textContent = `${settings.radius.toFixed(1)} km`;
    this.pace = real === 0 ? 'Paused' : real > 0.99 ? 'Shown in real time' : `Slowed down ${round(1 / real)} times`;
    $('spin-value').textContent = settings.spin === FASTEST ? `${FASTEST}` : settings.spin.toFixed(2);
    $('temperature-value').textContent = `${settings.temperature.toLocaleString('en')} K`;
  }

  updateHud(camera, { body, hole, orbiting, seen, watched }) {
    const { effects, show } = this.settings;
    const km = hole.heightAbove(camera) * body.km;
    $('distance').textContent = km > 1e5 ? `${(km / 1e6).toFixed(2)} million km` : `${km.toFixed(1)} km`;
    $('ground').textContent = hole.star ? 'surface' : 'event horizon';
    $('loading').hidden = body === this.settings.body;
    $('painted').textContent = hole.star ? 'surface' : 'event horizon';
    const rate = (r) => percent(effects.dilation ? r : 1);
    $('yours').textContent = rate(hole.hoverRate(camera));
    $('orbiting').textContent = rate(orbiting[0].clockRate(seen));
    $('orbiting-name').textContent = body.star ? 'Phobos' : 'Jupiter';
    $('orbiting-row').hidden = !show.orbiters;
    const { star, name, about, turns } = this.settings.body;
    if (!star || body !== this.settings.body) return;
    this.arrived ||= watched;
    $('fact-name').textContent = name;
    $('fact-about').textContent = about;
    const often = turns < 1 ? `One turn every ${(1 / turns).toFixed(1)} seconds` : `${turns} turns per second`;
    const count = Math.floor(turns * (watched - this.arrived));
    $('fact-turns').textContent = often;
    $('fact-pace').textContent = this.pace;
    $('fact-count').textContent = count > 1 ? `It really turned ${count.toLocaleString('en')} times since you got here` : '';
  }
}

/** Explanations behind the question marks: shown while the mouse is on one, or after a tap. */
function explain(box, isStar) {
  let open = null;
  const show = (mark) => {
    open = mark;
    box.hidden = !mark;
    if (!mark) return;
    box.textContent = (isStar() && mark.dataset.tipStar) || mark.dataset.tip;
    const at = mark.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = box;
    const below = at.bottom + 8;
    box.style.left = `${Math.max(8, Math.min(at.left - 20, innerWidth - width - 8))}px`;
    box.style.top = `${below + height < innerHeight ? below : Math.max(8, at.top - height - 8)}px`;
  };
  for (const mark of document.querySelectorAll('[data-tip]')) {
    mark.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && show(mark));
    mark.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && show(null));
    mark.addEventListener('click', () => show(open === mark && !mark.matches(':hover') ? null : mark));
    mark.addEventListener('blur', () => show(null));
  }
  document.addEventListener('pointerdown', (e) => {
    if (open && !open.contains(e.target)) show(null);
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && show(null));
  $('panel').addEventListener('scroll', () => show(null));
}
