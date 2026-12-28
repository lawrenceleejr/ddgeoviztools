// The sounds of a camera, very quiet and driven by what the camera does: a small
// motor in the lens for the focus and the zoom, and a larger servo when the page
// moves the camera. There is no noise in them, only turning parts, and every part
// turns in proportion to the speed on screen: the pitch climbs as the movement
// gathers and falls as it settles. The lens also ticks as its ring passes each mark.
// All of it lies above most of the music, where small speakers can play it. And one deep thud for a collision, so low that
// it takes headphones to hear it well.

// The parts of a motor: turns for each turn of its shaft, and loudness.
const PARTS = [[1, 1], [2, 0.55], [3.01, 0.4], [5.02, 0.16]];
const MARK = 0.085; // how far the ring turns from one tick to the next
const LAG = 0.022; // seconds; enough to smooth the steps between frames

class Motor {
  constructor(ctx, out, { slow, fast, gain }) {
    Object.assign(this, { slow, fast, gain });
    this.level = new GainNode(ctx, { gain: 0 });
    this.housing = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 400, Q: 0.4 });
    // The teeth of its gear make the tone flutter, faster as it turns faster.
    this.teeth = new GainNode(ctx, { gain: 0.72 });
    this.teeth.connect(this.housing).connect(this.level).connect(out);
    const turn = (ratio, to, amount) => {
      const o = new OscillatorNode(ctx, { type: 'sine', frequency: slow * ratio });
      o.connect(new GainNode(ctx, { gain: amount })).connect(to);
      o.start();
      return [o.frequency, ratio];
    };
    this.parts = PARTS.map(([ratio, amount]) => turn(ratio, this.teeth, amount));
    this.parts.push(turn(1 / 7, this.teeth.gain, 0.28));
  }

  run(speed, t) {
    const pitch = this.slow + (this.fast - this.slow) * speed;
    for (const [f, ratio] of this.parts) f.setTargetAtTime(pitch * ratio, t, LAG);
    this.housing.frequency.setTargetAtTime(pitch * 3.2, t, LAG);
    this.level.gain.setTargetAtTime(this.gain * speed ** 0.75, t, LAG);
  }
}

export class Foley {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = new GainNode(ctx, { gain: 0 });
    this.out.connect(ctx.destination);
    this.lens = new Motor(ctx, this.out, { slow: 260, fast: 820, gain: 0.05 });
    this.servo = new Motor(ctx, this.out, { slow: 150, fast: 560, gain: 0.06 });
    // A part coming to rest against its stop: a dull tap.
    const rate = ctx.sampleRate;
    this.tap = new AudioBuffer({ length: Math.round(0.05 * rate), sampleRate: rate });
    const d = this.tap.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.sin((i / rate) * 2 * Math.PI * 620) * Math.exp((-i / rate) * 170);
    // One mark passing: a tick, pitched and very short.
    this.tick = new AudioBuffer({ length: Math.round(0.02 * rate), sampleRate: rate });
    const k = this.tick.getChannelData(0);
    for (let i = 0; i < k.length; i++) k[i] = (0.7 * Math.sin((i / rate) * 2 * Math.PI * 1750) + 0.3 * Math.sin((i / rate) * 2 * Math.PI * 2900)) * Math.exp((-i / rate) * 420);
    this.moving = [0, 0];
    this.turned = 0;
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

  /** How fast the lens and the camera move now, 1 being brisk; call once a frame. */
  move(lens, camera, t = this.ctx.currentTime) {
    // Fast movements level off gently, so that the fastest still rise and fall.
    const now = [lens, camera].map((v) => (v > 0.01 ? 1 - Math.exp(-1.2 * v) : 0));
    [this.lens, this.servo].forEach((motor, i) => {
      const was = this.moving[i];
      if (now[i] || was) motor.run(now[i], t);
      if (was && !now[i]) this.hit(this.tap, t + 0.02, 0.09, 1 - 0.3 * i);
    });
    this.turned += now[0] * Math.min(0.1, Math.max(0, t - this.before));
    this.before = t;
    if (this.turned > MARK) { this.turned %= MARK; this.hit(this.tick, t, 0.11, 0.96 + 0.08 * Math.random()); }
    this.moving = now;
  }
}
