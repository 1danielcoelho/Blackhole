// What a turning star would sound like if each of its pulses was a click. Pulsars really are
// recorded like that. Fast ones become a tone.

const TONE = [16, 28]; // turns per second between which clicks turn into a tone
const VOLUME = 0.25;

export class Pulses {
  constructor() {
    this.phase = 0;
  }

  /** Browsers only allow sound after a click, so this must come from one. */
  start() {
    const context = (this.context = new AudioContext());
    this.out = new GainNode(context, { gain: 0 });
    const soft = new BiquadFilterNode(context, { type: 'lowpass', frequency: 5000 });
    this.out.connect(soft).connect(new DynamicsCompressorNode(context)).connect(context.destination);

    const count = 48; // of overtones, which add up to one short pulse per turn
    const parts = Float32Array.from({ length: count }, (_, i) => (i ? Math.exp(-i / 14) : 0));
    const periodicWave = context.createPeriodicWave(parts, new Float32Array(count));
    this.tone = new OscillatorNode(context, { periodicWave, frequency: 30 });
    this.toneGain = new GainNode(context, { gain: 0 });
    this.tone.connect(this.toneGain).connect(this.out);
    this.tone.start();

    const length = Math.round(0.09 * context.sampleRate);
    this.click = new AudioBuffer({ length, sampleRate: context.sampleRate });
    const data = this.click.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const t = i / context.sampleRate;
      data[i] = Math.exp(-60 * t) * Math.sin(2 * Math.PI * (70 * t + 2 * (1 - Math.exp(-40 * t)))) + 0.25 * Math.exp(-500 * t) * (2 * Math.random() - 1);
    }
  }

  /** `rate` is how many turns we see per second, and `phase` in turns, whole when a pulse arrives. */
  update(on, rate, phase) {
    if (on && !this.context) this.start();
    if (!this.context) return;
    const { currentTime } = this.context;
    this.out.gain.setTargetAtTime(on ? VOLUME : 0, currentTime, 0.05);
    const tone = Math.max(0, Math.min(1, (rate - TONE[0]) / (TONE[1] - TONE[0])));
    this.tone.frequency.setTargetAtTime(Math.max(rate, 1), currentTime, 0.02);
    this.toneGain.gain.setTargetAtTime(tone, currentTime, 0.02);
    const at = phase - Math.floor(phase);
    if (on && tone < 1 && rate > 0 && at < this.phase) {
      const source = new AudioBufferSourceNode(this.context, { buffer: this.click });
      source.connect(new GainNode(this.context, { gain: 1.5 * (1 - tone) })).connect(this.out);
      source.start();
    }
    this.phase = at;
  }
}
