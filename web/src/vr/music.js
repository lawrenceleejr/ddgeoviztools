// Ambient music, synthesised as it plays: nothing to download and it never
// repeats exactly. Every chord is a major ninth. The roots alternate a step of
// a major third, which shares few notes and sounds uncanny, with a fall of a
// fifth, which sounds like coming home; eight of them lead back to the start.
const ROOTS = [2, 10, 5, 1, 8, 4, 11, 7]; // D B♭ F D♭ A♭ E B G
const NINTH = [4, 7, 11, 14]; // third, fifth, seventh, ninth over the root
const BAR = 15; // seconds a chord lasts
const AHEAD = 4; // seconds scheduled in advance
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const between = (a, b) => a + (b - a) * Math.random();
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Put the four upper notes where they move least from the last chord. */
export function voicing(root, last) {
  let best = null;
  const walk = (left, notes, cost) => {
    if (!left.length) {
      const s = [...notes].sort((a, b) => a - b);
      const tight = s.slice(1).filter((n, i) => n - s[i] < 3).length; // one close pair is colour, two are mud
      const total = cost + 6 * Math.max(0, tight - 1) + 0.3 * Math.abs(s.reduce((a, b) => a + b, 0) / 4 - 61);
      if (!best || total < best.total) best = { total, notes };
      return;
    }
    const from = last[notes.length];
    left.forEach((n, i) => {
      const at = n + 12 * Math.round((from - n) / 12);
      walk(left.filter((_, k) => k !== i), [...notes, at], cost + Math.abs(at - from) + (at < 51 || at > 74 ? 20 : 0));
    });
  };
  walk(NINTH.map((n) => root + n), [], 0);
  return best.notes;
}

/** Everything that sounds, for a live or an offline context. */
class Band {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = new GainNode(ctx, { gain: 0 });
    const limit = new DynamicsCompressorNode(ctx, { threshold: -10, ratio: 12, attack: 0.01, release: 0.4 });
    limit.connect(this.out).connect(ctx.destination);
    this.dry = new GainNode(ctx, { gain: 0.55 });
    this.dry.connect(limit);
    // A large hall: noise that dies away, darker as it goes.
    const n = Math.round(ctx.sampleRate * 5);
    const hall = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: ctx.sampleRate });
    for (let c = 0; c < 2; c++) {
      const d = hall.getChannelData(c);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        low += (Math.random() * 2 - 1 - low) * (0.45 * (1 - t) ** 2 + 0.03);
        d[i] = low * Math.exp(-5.5 * t) * Math.min(1, i / 900);
      }
    }
    this.wet = new GainNode(ctx, { gain: 0.9 });
    this.wet.connect(new ConvolverNode(ctx, { buffer: hall })).connect(limit);
    this.notes = [54, 57, 61, 64]; // D major ninth
    this.bar = 0;
  }

  /** A slow swell. Returns the node to feed. */
  swell(t, attack, hold, release, peak, pan, wet = 0.8) {
    const { ctx } = this;
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.setTargetAtTime(0, t + attack + hold, release / 4);
    const p = new StereoPannerNode(ctx, { pan });
    g.connect(p);
    p.connect(this.dry);
    p.connect(new GainNode(ctx, { gain: wet })).connect(this.wet);
    return g;
  }

  tone(type, f, detune, t, end, to) {
    const o = new OscillatorNode(this.ctx, { type, frequency: f, detune });
    o.connect(to);
    o.start(t);
    o.stop(end);
    return o;
  }

  chord(t) {
    const { ctx } = this;
    const root = ROOTS[this.bar++ % ROOTS.length];
    this.notes = voicing(root, this.notes);
    const end = t + BAR + 12;
    // Strings: two detuned saws a voice behind a filter that opens and closes.
    this.notes.forEach((n, i) => {
      const f = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 0.6, frequency: 260 });
      f.frequency.setValueAtTime(260, t);
      f.frequency.linearRampToValueAtTime(between(800, 1300), t + BAR * 0.55);
      f.frequency.linearRampToValueAtTime(320, t + BAR + 6);
      f.connect(this.swell(t + i * 0.7, 5.5, BAR - 7, 6, 0.062, [-0.6, 0.35, -0.25, 0.65][i]));
      this.tone('sawtooth', hz(n), -7, t, end, f);
      this.tone('sawtooth', hz(n), 6, t, end, f);
      // An octave of glass above, just audible.
      this.tone('sine', hz(n + 12), between(-4, 4), t, end, this.swell(t + 2 + i, 6, BAR - 9, 6, 0.012, [0.7, -0.7, 0.4, -0.4][i], 1.4));
    });
    const bass = root + (root > 6 ? 24 : 36); // F1 to F♯2
    this.tone('sine', hz(bass), 0, t, end, this.swell(t, 4, BAR - 6, 5, 0.17, 0, 0.25));
    this.tone('triangle', hz(bass + 12), 3, t, end, this.swell(t, 5, BAR - 7, 5, 0.045, 0, 0.4));
    // Bells: notes of the same ninth, far up, at no particular time.
    for (let s = t + between(3, 5); s < t + BAR - 1; s += between(1.4, 4.6)) this.bell(s, root + pick([4, 7, 11, 14, 14, 19]) + 60 + (root > 6 ? 0 : 12) + pick([0, 0, 12]));
    // The uneasy part: a voice in the distance sliding up into the ninth, and
    // breath. Neither comes every time.
    if (Math.random() < 0.5) this.voice(t + between(4, 6), root + 14 + (root > 6 ? 48 : 60));
    if (Math.random() < 0.6) this.breath(t + between(0, 5));
  }

  bell(t, n) {
    const { ctx } = this;
    const g = new GainNode(ctx, { gain: 0 });
    const loud = between(0.012, 0.04);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud, t + 0.012);
    g.gain.setTargetAtTime(0, t + 0.012, 0.9);
    const p = new StereoPannerNode(ctx, { pan: between(-0.85, 0.85) });
    g.connect(p);
    p.connect(new GainNode(ctx, { gain: 0.35 })).connect(this.dry);
    p.connect(new GainNode(ctx, { gain: 1.6 })).connect(this.wet);
    const f = hz(n);
    const o = this.tone('sine', f, 0, t, t + 6, g);
    const depth = new GainNode(ctx, { gain: 0 });
    depth.gain.setValueAtTime(f * 1.1, t);
    depth.gain.setTargetAtTime(0, t, 0.25);
    this.tone('sine', f * 3.5, 0, t, t + 6, depth);
    depth.connect(o.frequency);
  }

  voice(t, n) {
    const { ctx } = this;
    const o = this.tone('sine', hz(n - 1), 0, t, t + 13, this.swell(t, 3.5, 2.5, 5, 0.022, between(-0.5, 0.5), 1.8));
    o.frequency.setValueAtTime(hz(n - 1), t + 1.5);
    o.frequency.exponentialRampToValueAtTime(hz(n), t + 4.5);
    const sway = new GainNode(ctx, { gain: 0 });
    sway.gain.setValueAtTime(0, t + 3);
    sway.gain.linearRampToValueAtTime(9, t + 7); // cents
    this.tone('sine', 4.6, 0, t, t + 13, sway);
    sway.connect(o.detune);
  }

  breath(t) {
    const { ctx } = this;
    this.air ??= (() => {
      const b = new AudioBuffer({ length: ctx.sampleRate * 3, sampleRate: ctx.sampleRate });
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      return b;
    })();
    const s = new AudioBufferSourceNode(ctx, { buffer: this.air, loop: true });
    const f = new BiquadFilterNode(ctx, { type: 'bandpass', Q: 2.2, frequency: 300 });
    f.frequency.setValueAtTime(280, t);
    f.frequency.exponentialRampToValueAtTime(between(600, 950), t + 5);
    f.frequency.exponentialRampToValueAtTime(240, t + 11);
    s.connect(f).connect(this.swell(t, 5, 0.5, 6, 0.02, between(-0.7, 0.7), 1.2));
    s.start(t);
    s.stop(t + 14);
  }
}

/** The speaker, 24 units square: always, when on, when off. The page has the same paths. */
export const SPEAKER = ['M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z', 'M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11', 'M16 9.5l5 5M21 9.5l-5 5'];

const KEY = 'maia-music';

export class Music {
  constructor(changed) {
    this.changed = changed;
    this.on = true; // wanted; a browser allows sound only after a first touch
    this.volume = 0.5;
    this.hushed = false; // a view inside another page keeps quiet
    try { Object.assign(this, JSON.parse(localStorage.getItem(KEY))); } catch { /* private window */ }
    const first = (e) => {
      if (this.on && !this.hushed && !e.target.closest?.('#music')) this.sound();
      if (this.ctx) for (const type of ['click', 'keydown', 'pointerup']) removeEventListener(type, first, true);
    };
    for (const type of ['click', 'keydown', 'pointerup']) addEventListener(type, first, true);
    document.addEventListener('visibilitychange', () => this.sound());
  }

  get playing() { return !!this.ctx && this.on && !this.hushed; }

  set(state) {
    Object.assign(this, state);
    try { localStorage.setItem(KEY, JSON.stringify({ on: this.on, volume: this.volume })); } catch { /* private window */ }
    this.sound();
    this.changed();
  }

  /** The button: before the first touch it starts what was only waiting. */
  toggle() { this.set({ on: !this.playing }); }

  hush(on) { this.hushed = on; if (this.ctx || !on) this.sound(); this.changed(); }

  /** Make what is heard match what is wanted. */
  sound() {
    const want = this.on && !this.hushed && !document.hidden;
    if (!this.ctx) {
      if (!want || !navigator.userActivation?.isActive && navigator.userActivation) return;
      this.ctx = new AudioContext({ latencyHint: 'playback' });
      this.band = new Band(this.ctx);
      this.next = this.ctx.currentTime + 0.1;
      this.changed();
    }
    const { ctx, band } = this;
    clearTimeout(this.rest);
    // Slider steps should sound even, so loudness follows the square.
    band.out.gain.cancelScheduledValues(ctx.currentTime);
    band.out.gain.setTargetAtTime(want ? this.volume ** 2 * 2.2 : 0, ctx.currentTime, want ? 0.5 : 0.25);
    if (want) {
      ctx.resume().catch(() => {});
      this.timer ??= setInterval(() => this.compose(), 500);
      this.compose();
    } else {
      this.rest = setTimeout(() => { clearInterval(this.timer); this.timer = null; ctx.suspend().catch(() => {}); }, 1200);
    }
  }

  compose() {
    if (this.next < this.ctx.currentTime) this.next = this.ctx.currentTime + 0.1; // slept through a bar
    while (this.next < this.ctx.currentTime + AHEAD) { this.band.chord(this.next); this.next += BAR; }
  }

  /** The same music as a buffer, to be listened to or measured. */
  async render(seconds, sampleRate = 32000) {
    const ctx = new OfflineAudioContext(2, seconds * sampleRate, sampleRate);
    const band = new Band(ctx);
    band.out.gain.value = 0.4;
    for (let t = 0; t < seconds; t += BAR) band.chord(t);
    return ctx.startRendering();
  }
}
