// The panel with the readouts and the options.

import { LIGHT_SECOND, heightAbove, hoverRate } from './physics.js';
import { CLOCK, ORBITERS, orbiterRate } from './props.js';

const $ = (id) => document.getElementById(id);
export const EFFECTS = ['bend', 'delay', 'dilation', 'shift', 'beaming'];
export const SHOWN = ['disk', 'stars', 'orbiters', 'trails', 'grid', 'skyGrid', 'horizon', 'glare'];

const percent = (rate) => `${(100 * rate).toFixed(1)}%`;

export class UI {
  constructor() {
    this.settings = { effects: {}, show: {} };
    $('panel').addEventListener('input', () => this.read());
    const phone = matchMedia('(max-width: 600px), (max-height: 600px)');
    $('options').open = !phone.matches;
    $('view').addEventListener('pointerdown', () => {
      if (phone.matches) $('options').open = false;
    });
    explain($('tip'));
    this.read();
  }

  read() {
    const { settings } = this;
    for (const name of EFFECTS) settings.effects[name] = $(name).checked;
    for (const name of SHOWN) settings.show[name] = $(name).checked;
    settings.speed = $('speed').valueAsNumber;
    settings.temperature = $('temperature').valueAsNumber;
    $('speed-value').textContent = settings.speed === 0 ? 'paused' : `${settings.speed}×`;
    $('temperature-value').textContent = `${settings.temperature.toLocaleString('en')} K`;
  }

  /** `seen` is the T at which the light we see now passed near the hole. */
  updateHud(distance, seen) {
    $('distance').textContent = `${((heightAbove(distance) * LIGHT_SECOND) / 1e6).toFixed(2)} million km`;
    const { effects, show } = this.settings;
    const rate = (r) => percent(effects.dilation ? r : 1);
    $('yours').textContent = rate(hoverRate(distance));
    $('orbiting').textContent = rate(orbiterRate(ORBITERS.find((o) => o.look === CLOCK), seen));
    $('orbiting-row').hidden = !show.orbiters;
  }
}

/** Explanations behind the question marks: shown while the mouse is on one, or after a tap. */
function explain(box) {
  let open = null;
  const show = (mark) => {
    open = mark;
    box.hidden = !mark;
    if (!mark) return;
    box.textContent = mark.dataset.tip;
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
