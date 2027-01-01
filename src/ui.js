// The panel with the readouts and the options.

import { BODIES } from './bodies.js';
import { FASTEST } from './physics.js';
import { CLOCK } from './props.js';

const $ = (id) => document.getElementById(id);
export const EFFECTS = ['bend', 'delay', 'dilation', 'shift', 'beaming'];
export const SHOWN = ['disk', 'field', 'beams', 'stars', 'orbiters', 'trails', 'grid', 'skyGrid', 'horizon', 'glare'];

// These start out like this for each body, and are then remembered
const OWN = {
  hole: { speed: 1, spin: 0, temperature: 3.3, disk: true },
  neutron: { slow: -4.15, radius: 12, turns: 0, temperature: 3.75, disk: false, field: false, beams: false },
  pulsar: { slow: -3.7, radius: 12, turns: 2.855, temperature: 3.75, disk: false, field: false, beams: true },
  magnetar: { slow: 0, radius: 12, turns: -0.88, temperature: 3.85, disk: false, field: true, beams: false },
};

const percent = (rate) => `${(100 * rate).toFixed(1)}%`;

export class UI {
  constructor() {
    this.settings = { effects: {}, show: {} };
    this.own = structuredClone(OWN);
    this.name = 'hole';
    $('body').value = this.name; // browsers remember it when reloading
    this.load();
    $('panel').addEventListener('input', () => {
      const name = $('body').value;
      if (name === this.name) this.read();
      else {
        this.name = name;
        this.load();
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
    $('hot').textContent = star ? 'Surface' : 'Disk';
    $('drop-thing').textContent = star ? 'Drop an asteroid' : 'Drop a planet';
  }

  read() {
    const { settings } = this;
    const body = (settings.body = BODIES[this.name]);
    const own = this.own[this.name];
    for (const id of Object.keys(own)) own[id] = typeof own[id] === 'boolean' ? $(id).checked : $(id).valueAsNumber;
    for (const name of EFFECTS) settings.effects[name] = $(name).checked;
    for (const name of SHOWN) settings.show[name] = $(name).checked;
    const slow = $('slow').valueAsNumber;
    const real = body.star ? (slow < -5.001 ? 0 : 10 ** slow) : $('speed').valueAsNumber;
    settings.speed = real / body.seconds; // T per second
    settings.radius = $('radius').valueAsNumber;
    settings.turns = 10 ** $('turns').valueAsNumber;
    settings.spin = Math.min($('spin').valueAsNumber, FASTEST);
    settings.temperature = Number((10 ** $('temperature').valueAsNumber).toPrecision(2));
    $('speed-value').textContent = real === 0 ? 'paused' : `${real}×`;
    const round = (v) => Number(v.toPrecision(2)).toLocaleString('en');
    $('slow-value').textContent = real === 0 ? 'paused' : real === 1 ? 'real time' : `${round(1 / real)}× slower`;
    $('radius-value').textContent = `${settings.radius.toFixed(1)} km`;
    const { turns } = settings;
    $('turns-value').textContent = turns < 0.99 ? `a turn in ${(1 / turns).toFixed(1)} s` : `${Number(turns.toPrecision(3))} per second`;
    $('spin-value').textContent = settings.spin === FASTEST ? `${FASTEST}` : settings.spin.toFixed(2);
    $('temperature-value').textContent = `${settings.temperature.toLocaleString('en')} K`;
  }

  updateHud(camera, { body, hole, orbiting, seen }) {
    const { effects, show } = this.settings;
    const km = hole.heightAbove(camera) * body.km;
    $('distance').textContent = km > 1e5 ? `${(km / 1e6).toFixed(2)} million km` : `${km.toFixed(1)} km`;
    $('ground').textContent = hole.star ? 'surface' : 'event horizon';
    $('loading').hidden = body === this.settings.body;
    $('painted').textContent = hole.star ? 'surface' : 'event horizon';
    const rate = (r) => percent(effects.dilation ? r : 1);
    $('yours').textContent = rate(hole.hoverRate(camera));
    $('orbiting').textContent = rate(orbiting.find((o) => o.look === CLOCK).clockRate(seen));
    $('orbiting-row').hidden = !show.orbiters;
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
