// The sounds of a camera, very quiet and driven by what the camera does: a small
// gear in the lens for the focus and the zoom, and a larger one when the page
// moves the camera. As in a real servo there are ticks, which come faster as the
// movement does, over a faint whirr of gears that is up to speed at once, holds,
// and stops. The pitch gives only a little with the speed: a tone that slides far
// up and down sounds like an animal. And one deep thud for a collision, so low
// that it takes headphones to hear it well.
const GIVE = 0.12; // how much higher the pitch is at full speed
const [BLIP, SOFTER, HUM] = [0.1, 0.7, 0.078]; // of a physics run: how long a blip is, how loud every other one, and all
const CROSSING = 3e4 / 2 ** 9; // blips a second: the 30 kHz of a physics run nine octaves down, which is close to a B♭
// How loud what is 30 kHz a whole number of octaves down is besides, from 469 Hz to 3750 Hz: more would whistle.
const OCTAVES = { 8: 0.07, 16: 0.1, 32: 0.05, 64: 0.025 };

/** A struck part: `modes` are [frequency, loudness, how fast it dies away]. */
function struck(ctx, modes) {
  const rate = ctx.sampleRate;
  const b = new AudioBuffer({ length: Math.round(0.05 * rate), sampleRate: rate });
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) {
    const t = i / rate;
    for (const [f, loud, fade] of modes) d[i] += loud * Math.sin(2 * Math.PI * f * t) * Math.exp(-fade * t);
    d[i] *= Math.min(1, i / (0.0003 * rate));
  }
  return b;
}

/** Wheels are never quite round: some teeth land harder, and a little early or late. */
const TEETH = [1, 0.62, 0.8, 0.55, 0.9, 0.6, 0.72, 0.5];

class Gear {
  /** `slow` to `fast`: ticks a second, few enough to stay apart. */
  constructor(foley, { slow, fast, gain, tooth, rest, mesh }) {
    Object.assign(this, { foley, slow, fast, gain, tooth: struck(foley.ctx, tooth), rest: struck(foley.ctx, rest) });
    this.speed = 0;
    this.turned = 0; // teeth
    // Two pairs of wheels, not in tune with each other. Wheels that are not quite
    // round make each one waver many times a second, which is the roughness.
    const { ctx } = foley;
    this.whirr = new GainNode(ctx, { gain: 0 });
    this.whirr.connect(foley.out);
    this.wheels = mesh.flatMap(([f, shaft, loud]) => {
      const teeth = new OscillatorNode(ctx, { type: 'sine', frequency: f });
      const round = new OscillatorNode(ctx, { type: 'triangle', frequency: shaft });
      const waver = new GainNode(ctx, { gain: loud / 2 });
      round.connect(new GainNode(ctx, { gain: loud / 2 })).connect(waver.gain);
      teeth.connect(waver).connect(this.whirr);
      teeth.start(); round.start();
      return [[teeth.frequency, f], [round.frequency, shaft]];
    });
  }

  /** Turn at `speed`, 0..1, from `t` for the `dt` seconds until the next frame. */
  run(speed, t, dt) {
    const { foley, gain } = this;
    const pitch = 1 + GIVE * (speed - 0.5);
    if (speed) for (const [f, at] of this.wheels) f.setTargetAtTime(at * pitch, t, 0.03);
    if (speed || this.speed) this.whirr.gain.setTargetAtTime(speed && gain * 0.075 * (0.5 + 0.5 * speed), t, 0.018);
    if (speed) {
      if (!this.speed) this.turned = Math.ceil(this.turned) - 0.02; // the first tooth bites at once
      const rate = this.slow + (this.fast - this.slow) * speed;
      const from = this.turned;
      this.turned += rate * dt;
      for (let n = Math.floor(from) + 1; n <= this.turned; n++) {
        const k = n % TEETH.length;
        const at = t + (n - from) / rate + 0.004 * TEETH[(k + 3) % TEETH.length];
        foley.hit(this.tooth, at, gain * TEETH[k] * (0.45 + 0.55 * speed), pitch);
      }
    } else if (this.speed) foley.hit(this.rest, t + 0.03, gain * 0.9, 1);
    this.speed = speed;
  }
}

export class Foley {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = new GainNode(ctx, { gain: 0 });
    this.out.connect(ctx.destination);
    // No two modes are in a simple ratio, so a tick is a knock and not a note.
    this.lens = new Gear(this, { slow: 9, fast: 24, gain: 0.19, mesh: [[1690, 47, 0.6], [2530, 31, 0.4]], tooth: [[1830, 0.6, 620], [2970, 0.4, 900], [4710, 0.16, 1400]], rest: [[870, 0.7, 260], [1430, 0.35, 420]] });
    this.servo = new Gear(this, { slow: 8, fast: 19, gain: 0.2, mesh: [[930, 37, 0.6], [1510, 23, 0.4]], tooth: [[760, 0.6, 420], [1310, 0.45, 520], [2390, 0.25, 800]], rest: [[410, 0.8, 170], [690, 0.4, 260]] });
    this.tap = struck(ctx, [[620, 1, 170]]);
    this.before = 0;
  }

  hit(buffer, t, gain, speed) {
    const s = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: speed });
    s.connect(new GainNode(this.ctx, { gain })).connect(this.out);
    s.start(t);
  }

  /** A collision: a drum's falling note, with the knock that starts it. */
  thud(t = this.ctx.currentTime + 0.005) {
    const { ctx } = this;
    this.last?.gain.setTargetAtTime(0, t, 0.012); // stepping quickly must not pile them up
    const body = new GainNode(ctx, { gain: 0 });
    body.gain.setValueAtTime(0, t);
    body.gain.linearRampToValueAtTime(0.3, t + 0.006);
    body.gain.setTargetAtTime(0, t + 0.03, 0.15);
    const drum = new OscillatorNode(ctx, { type: 'sine', frequency: 105 });
    drum.frequency.setValueAtTime(105, t);
    drum.frequency.exponentialRampToValueAtTime(44, t + 0.09);
    drum.frequency.exponentialRampToValueAtTime(36, t + 0.7);
    drum.connect(body).connect(this.out);
    const beater = new AudioBufferSourceNode(ctx, { buffer: this.tap, playbackRate: 0.2 });
    beater.connect(new GainNode(ctx, { gain: 0.12 })).connect(body);
    for (const s of [drum, beater]) { s.start(t); s.stop(t + 1.2); }
    this.last = body;
  }

  /** Something under load: a very low hum that rises with it, 0..1. */
  strain(p) {
    if (!p && !this.load) return;
    const { ctx } = this;
    const t = ctx.currentTime;
    if (!this.load) {
      const hum = new GainNode(ctx, { gain: 0 });
      hum.connect(this.out);
      const notes = [41, 61.9].map((f, i) => { const o = new OscillatorNode(ctx, { type: 'sine', frequency: f }); o.connect(new GainNode(ctx, { gain: i ? 0.35 : 1 })).connect(hum); o.start(t); return [o, f]; });
      this.load = { hum, notes };
    }
    this.load.hum.gain.setTargetAtTime(0.16 * p * p, t, 0.05);
    for (const [o, f] of this.load.notes) o.frequency.setTargetAtTime(f * (1 + 0.45 * p), t, 0.06);
    if (!p) { for (const [o] of this.load.notes) o.stop(t + 0.5); this.load = null; }
  }

  /** Wheels on rails and the air, for the coaster of the ride, 0..1: far below a hiss. */
  rush(v) {
    if (!v && !this.wind) return;
    const { ctx } = this;
    const t = ctx.currentTime;
    if (!this.wind) {
      const n = 2 * ctx.sampleRate;
      const buffer = new AudioBuffer({ length: n, sampleRate: ctx.sampleRate });
      const d = buffer.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const noise = new AudioBufferSourceNode(ctx, { buffer, loop: true });
      const air = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 120, Q: 0.3 });
      const out = new GainNode(ctx, { gain: 0 });
      noise.connect(air).connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 700, Q: 0.3 })).connect(out).connect(this.out);
      noise.start(t);
      this.wind = { noise, air, out };
    }
    this.wind.out.gain.setTargetAtTime(0.5 * v, t, 0.08);
    this.wind.air.frequency.setTargetAtTime(110 + 420 * v, t, 0.08);
    if (!v) { this.wind.noise.stop(t + 0.6); this.wind = null; }
  }

  /** The machine during a physics run: a blip for each bunch, that is a square wave which is
   *  up for a tenth of the time. At 30 kHz nobody could hear it; nine octaves below that it is
   *  close to a B♭. The octaves between, up towards 30 kHz, are brought out. The rate of crossings does not change, so
   *  neither does the note, whatever the music does. It winds up and down. */
  hum(on) {
    const { ctx } = this;
    const t = ctx.currentTime;
    if (on && !this.beam) {
      // Every other blip is softer, which makes it rougher: so the wave holds two of them.
      this.blips ??= (() => {
        const real = Float32Array.from({ length: 65 }, (_, n) => (n ? (Math.sin(Math.PI * n * BLIP / 2) / n) * (1 + SOFTER * (-1) ** n) : 0));
        return new PeriodicWave(ctx, { real, imag: new Float32Array(65) });
      })();
      const out = new GainNode(ctx, { gain: 0 });
      out.connect(this.out);
      out.gain.setTargetAtTime(HUM, t, 0.7);
      // The sharpest of the edge is taken off. Two that are not quite in tune, so that it breathes.
      const edge = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1300, Q: 0.4 });
      edge.connect(out);
      const notes = [[0, 1], [4, 0.4]].map(([detune, gain]) => {
        const o = new OscillatorNode(ctx, { periodicWave: this.blips, frequency: CROSSING * 0.3, detune });
        o.frequency.setTargetAtTime(CROSSING / 2, t, 0.5);
        o.connect(new GainNode(ctx, { gain })).connect(edge);
        o.start(t);
        return o;
      });
      this.octaves ??= (() => {
        const imag = Float32Array.from({ length: 65 }, (_, n) => OCTAVES[n] ?? 0);
        return new PeriodicWave(ctx, { real: new Float32Array(65), imag, disableNormalization: true });
      })();
      const high = new OscillatorNode(ctx, { periodicWave: this.octaves, frequency: CROSSING * 0.6 });
      high.frequency.setTargetAtTime(CROSSING, t, 0.5);
      high.connect(out);
      high.start(t);
      this.beam = { out, notes, high };
    } else if (!on && this.beam) {
      const { out, notes, high } = this.beam;
      out.gain.cancelScheduledValues(t);
      out.gain.setTargetAtTime(0, t, 0.45);
      for (const o of [...notes, high]) { o.frequency.cancelScheduledValues(t); o.frequency.setTargetAtTime(CROSSING * (o === high ? 0.54 : 0.27), t, 0.6); o.stop(t + 3); }
      this.beam = null;
    }
  }

  /** How fast the lens and the camera move now, 1 being brisk; call once a frame. */
  move(lens, camera, t = this.ctx.currentTime) {
    const dt = Math.min(0.1, Math.max(0, t - this.before));
    this.before = t;
    // Fast movements level off gently, so that the fastest still rise and fall.
    const [l, c] = [lens, camera].map((v) => (v > 0.01 ? 1 - Math.exp(-1.2 * v) : 0));
    this.lens.run(l, t, dt);
    this.servo.run(c, t, dt);
  }
}
