// The sounds of a camera, very quiet and driven by what the camera does: a small
// gear in the lens for the focus and the zoom, and a larger one when the page
// moves the camera. A gear is heard as its teeth, one tick after another, and the
// ticks come faster as the movement does. Their pitch is that of the metal and
// never changes: a tone that slides up and down sounds like an animal. And one
// deep thud for a collision, so low that it takes headphones to hear it well.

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
  constructor(foley, { slow, fast, gain, tooth, rest }) {
    Object.assign(this, { foley, slow, fast, gain, tooth: struck(foley.ctx, tooth), rest: struck(foley.ctx, rest) });
    this.speed = 0;
    this.turned = 0; // teeth
  }

  /** Turn at `speed`, 0..1, from `t` for the `dt` seconds until the next frame. */
  run(speed, t, dt) {
    const { foley, gain } = this;
    if (speed) {
      if (!this.speed) this.turned = Math.ceil(this.turned) - 0.02; // the first tooth bites at once
      const rate = this.slow + (this.fast - this.slow) * speed;
      const from = this.turned;
      this.turned += rate * dt;
      for (let n = Math.floor(from) + 1; n <= this.turned; n++) {
        const k = n % TEETH.length;
        const at = t + (n - from) / rate + 0.004 * TEETH[(k + 3) % TEETH.length];
        foley.hit(this.tooth, at, gain * TEETH[k] * (0.45 + 0.55 * speed), 1);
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
    this.lens = new Gear(this, { slow: 9, fast: 24, gain: 0.1, tooth: [[1830, 0.6, 620], [2970, 0.4, 900], [4710, 0.16, 1400]], rest: [[870, 0.7, 260], [1430, 0.35, 420]] });
    this.servo = new Gear(this, { slow: 8, fast: 19, gain: 0.105, tooth: [[760, 0.6, 420], [1310, 0.45, 520], [2390, 0.25, 800]], rest: [[410, 0.8, 170], [690, 0.4, 260]] });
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
