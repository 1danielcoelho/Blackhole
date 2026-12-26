// The panel with the readouts and the options.

import { LIGHT_SECOND, hoverRate } from './physics.js';
import { CLOCK, ORBITERS } from './props.js';

const $ = (id) => document.getElementById(id);
export const EFFECTS = ['bend', 'delay', 'dilation', 'shift', 'beaming'];
export const SHOWN = ['disk', 'stars', 'orbiters', 'grid', 'skyGrid', 'horizon', 'glare'];

const percent = (rate) => `${(100 * rate).toFixed(1)}%`;
const stops = (v) => (v === 0 ? 'normal' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} stops`);

export class UI {
  constructor(onChange) {
    this.settings = { effects: {}, show: {} };
    this.onChange = onChange;
    $('panel').addEventListener('input', () => this.read());
    const phone = matchMedia('(max-width: 600px), (max-height: 600px)');
    $('options').open = !phone.matches;
    $('view').addEventListener('pointerdown', () => {
      if (phone.matches) $('options').open = false;
    });
    this.read();
  }

  read() {
    const { settings } = this;
    for (const name of EFFECTS) settings.effects[name] = $(name).checked;
    for (const name of SHOWN) settings.show[name] = $(name).checked;
    settings.speed = $('speed').valueAsNumber;
    settings.exposure = $('exposure').valueAsNumber;
    settings.temperature = $('temperature').valueAsNumber;
    settings.fov = $('fov').valueAsNumber;
    $('speed-value').textContent = settings.speed === 0 ? 'paused' : `${settings.speed}×`;
    $('exposure-value').textContent = stops(settings.exposure);
    $('temperature-value').textContent = `${settings.temperature.toLocaleString('en')} K`;
    $('fov-value').textContent = `${settings.fov}°`;
    this.onChange(settings);
  }

  /** `clock` is the time shown by a clock next to the camera, in s. */
  updateHud(distance, clock) {
    $('distance').textContent = `${(Math.round((distance * LIGHT_SECOND) / 1e4) / 100).toFixed(2)} million km`;
    const { dilation } = this.settings.effects;
    const rate = (r) => (dilation ? r : 1);
    $('yours').textContent = percent(rate(hoverRate(distance)));
    const [inner, outer] = ORBITERS.filter((o) => o.look === CLOCK);
    $('inner').textContent = percent(rate(inner.rate));
    $('outer').textContent = percent(rate(outer.rate));
    $('red-hand').setAttribute('transform', `rotate(${(6 * clock) % 360})`);
    $('black-hand').setAttribute('transform', `rotate(${(clock / 10) % 360})`);
  }
}
