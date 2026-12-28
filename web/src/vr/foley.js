// The sounds of a camera, very quiet and driven by what the camera does: the
// rub and faint clicks of a lens ring when the focus or the zoom turns, and a
// small servo when the page moves the camera. Speed sets loudness and pitch,
// so sound and picture start, swell and stop together. And one deep thud for a
// collision, so low that it takes headphones to hear it well.
const STEP = 0.075; // how far the ring turns from one click to the next

export class Foley {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = new GainNode(ctx, { gain: 0 });
    this.out.connect(ctx.destination);
    const rate = ctx.sampleRate;
    const make = (seconds, f) => {
      const b = new AudioBuffer({ length: Math.round(seconds * rate), sampleRate: rate });
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = f(i / rate);
      return b;
    };
    const noise = () => Math.random() * 2 - 1;

    // Greased metal on metal: a band of noise.
    this.rubTone = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 900, Q: 0.8 });
    this.rub = new GainNode(ctx, { gain: 0 });
    const hiss = new AudioBufferSourceNode(ctx, { buffer: make(2, noise), loop: true });
    hiss.connect(this.rubTone).connect(this.rub).connect(this.out);
    hiss.start();

    // A motor and the gear it drives, muffled by the housing.
    this.servo = new GainNode(ctx, { gain: 0 });
    const housing = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1500, Q: 0.5 });
    housing.connect(this.servo).connect(this.out);
    this.motors = [['triangle', 1, 1], ['sine', 3.02, 0.35], ['sine', 7.1, 0.12]].map(([type, ratio, gain]) => {
      const o = new OscillatorNode(ctx, { type, frequency: 120 * ratio });
      o.connect(new GainNode(ctx, { gain })).connect(housing);
      o.start();
      return [o.frequency, ratio];
    });

    // One tooth falling into place.
    this.tooth = make(0.02, (t) => (noise() * 0.6 + Math.sin(t * 2 * Math.PI * 2300)) * Math.exp(-t * 420));
    this.turned = 0;
    this.moving = [0, 0];
  }

  click(t, gain, speed) {
    const s = new AudioBufferSourceNode(this.ctx, { buffer: this.tooth, playbackRate: speed * (0.94 + 0.12 * Math.random()) });
    s.connect(new GainNode(this.ctx, { gain: gain * (0.7 + 0.6 * Math.random()) })).connect(this.out);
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
    const beater = new AudioBufferSourceNode(ctx, { buffer: this.tooth, playbackRate: 0.07 });
    beater.connect(new GainNode(ctx, { gain: 0.12 })).connect(body);
    for (const s of [drum, beater]) { s.start(t); s.stop(t + 1.2); }
    this.last = body;
  }

  /** How fast the ring and the servo turn now, about 0..1; call once a frame. */
  move(ring, servo, dt, t = this.ctx.currentTime) {
    const [r, s] = [ring, servo].map((v) => (v > 0.01 ? Math.min(1, v) : 0));
    const [wasRing, wasServo] = this.moving;
    if (!r && !s && !wasRing && !wasServo) return;
    this.moving = [r, s];
    this.rub.gain.setTargetAtTime(0.05 * r ** 0.8 + 0.008 * s, t, 0.04);
    this.rubTone.frequency.setTargetAtTime(800 + 1500 * Math.max(r, 0.5 * s), t, 0.05);
    this.servo.gain.setTargetAtTime(0.022 * s ** 0.7, t, 0.05);
    for (const [f, ratio] of this.motors) f.setTargetAtTime((95 + 260 * s) * ratio, t, 0.06);
    this.turned += r * dt;
    if (this.turned > STEP) { this.turned %= STEP; this.click(t, 0.035, 1); }
    // Each comes to rest against its stop.
    if (wasRing && !r) this.click(t + 0.02, 0.04, 0.6);
    if (wasServo && !s) this.click(t + 0.03, 0.045, 0.4);
  }
}
