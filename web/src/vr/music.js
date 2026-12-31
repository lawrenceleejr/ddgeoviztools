import { Foley } from './foley.js';

// Ambient music, synthesised as it plays: nothing to download and it never
// repeats exactly. Every chord is a major ninth. The roots alternate a step of
// a major third, which shares few notes and sounds uncanny, with a fall of a
// fifth, which sounds like coming home; eight of them lead back to the start.
const ROOTS = [2, 10, 5, 1, 8, 4, 11, 7]; // D B♭ F D♭ A♭ E B G
const NINTH = [4, 7, 11, 14]; // third, fifth, seventh, ninth over the root
const BAR = 16; // seconds from one chord to the next, about half of it spent sliding
const LOW = 0.3; // what is left of the music while someone speaks
const FULL = 1.2; // gain at full volume; the loudest moments then reach about 0.65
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
    // No compressor or limiter: they bend low sines audibly. The levels below
    // leave room instead, 3 dB or more at full volume. Small speakers cannot play
    // the lowest octave and buzz when asked to, so it is taken out.
    const mix = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 55, Q: 0.7 });
    mix.connect(this.out).connect(ctx.destination);
    this.dry = new GainNode(ctx, { gain: 0.55 });
    this.dry.connect(mix);
    // A large hall: noise that dies away, darker as it goes.
    const n = Math.round(ctx.sampleRate * 4);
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
    this.wet.connect(new ConvolverNode(ctx, { buffer: hall })).connect(mix);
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

  /** One player that never stops: it holds a note, then slides to the next. */
  player(t, note, { loud, pan, wet, spread }) {
    const { ctx } = this;
    this.wave ??= new PeriodicWave(ctx, { real: [0, 0, 0, 0], imag: [0, 1, 0.05, 0.008], disableNormalization: true });
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.setValueAtTime(0, t);
    const p = new StereoPannerNode(ctx, { pan });
    g.connect(p);
    p.connect(this.dry);
    p.connect(new GainNode(ctx, { gain: wet })).connect(this.wet);
    // Two of them a few cents apart, which beat slowly against each other.
    const pair = [-spread, spread].map((detune) => {
      const o = new OscillatorNode(ctx, { periodicWave: this.wave, frequency: hz(note), detune });
      o.connect(g);
      o.start(t);
      return o.frequency;
    });
    return { pair, gain: g.gain, note, loud, free: t };
  }

  /** Slide to `note` in `time` seconds, a little softer on the way. */
  slide(p, note, t, time) {
    const from = Math.max(t, p.free);
    if (note !== p.note) {
      const curve = Float32Array.from({ length: 129 }, (_, i) => {
        const x = i / 128;
        return hz(p.note + (note - p.note) * x * x * (3 - 2 * x));
      });
      for (const f of p.pair) f.setValueCurveAtTime(curve, from, time);
    }
    p.gain.linearRampToValueAtTime(p.loud * 0.7, from + time * 0.5);
    p.gain.linearRampToValueAtTime(p.loud * between(0.85, 1.1), from + time + 2);
    p.note = note;
    p.free = from + time + 0.05;
  }

  // As on an MPE keyboard, every note of the chord has its own pitch bend and
  // its own pressure. Each one leaves at its own moment and takes its own time.
  chord(t) {
    const root = ROOTS[this.bar++ % ROOTS.length];
    this.notes = voicing(root, this.notes);
    const low = this.low ?? 38;
    this.low = root + 12 * Math.round((low - root) / 12);
    if (this.low < 34) this.low += 12;
    if (this.low > 46) this.low -= 12;
    const want = [...this.notes, this.low, this.low + 12];
    if (!this.players) {
      this.players = want.map((n, i) => this.player(t, n, [
        { loud: 0.075, pan: -0.55, wet: 0.8, spread: 3 },
        { loud: 0.075, pan: 0.35, wet: 0.8, spread: 4 },
        { loud: 0.075, pan: -0.2, wet: 0.8, spread: 3.5 },
        { loud: 0.075, pan: 0.6, wet: 0.8, spread: 4.5 },
        { loud: 0.07, pan: 0, wet: 0.1, spread: 0.8 },
        { loud: 0.03, pan: 0, wet: 0.3, spread: 1.5 },
      ][i]));
      for (const p of this.players) p.gain.linearRampToValueAtTime(p.loud, t + 5);
      for (const p of this.players) p.free = t + 5;
    } else {
      const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
      want.forEach((n, i) => this.slide(this.players[i], n, t + (i < 4 ? order[i] * 1.1 : 0.8), i < 4 ? between(4.2, 5.6) : 5.5));
    }
    // Bells: notes of the same ninth, far up, once the chord has arrived.
    for (let s = t + between(9, 10); s < t + BAR + 1; s += between(1.4, 4.2)) this.bell(s, root + pick([4, 7, 11, 14, 14, 19]) + 60 + (root > 6 ? 0 : 12) + pick([0, 0, 12]));
    // The uneasy part: a voice in the distance that slides up into the ninth,
    // and breath. Neither comes every time.
    if (Math.random() < 0.5) this.voice(t + between(6, 8), root + 14 + (root > 6 ? 48 : 60));
    if (Math.random() < 0.6) this.breath(t + between(0, 5));
  }

  bell(t, n) {
    const { ctx } = this;
    const g = new GainNode(ctx, { gain: 0 });
    const loud = between(0.012, 0.04);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud, t + 0.04);
    g.gain.setTargetAtTime(0, t + 0.04, 0.9);
    const p = new StereoPannerNode(ctx, { pan: between(-0.85, 0.85) });
    g.connect(p);
    p.connect(new GainNode(ctx, { gain: 0.35 })).connect(this.dry);
    p.connect(new GainNode(ctx, { gain: 1.6 })).connect(this.wet);
    const f = hz(n);
    const o = this.tone('sine', f, 0, t, t + 6, g);
    const depth = new GainNode(ctx, { gain: 0 });
    depth.gain.setValueAtTime(f * 0.3, t); // a hint of a strike, then a plain sine
    depth.gain.setTargetAtTime(0, t, 0.15);
    this.tone('sine', f * 2, 0, t, t + 6, depth);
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
    s.connect(f).connect(this.swell(t, 5, 0.5, 6, 0.014, between(-0.7, 0.7), 1.2));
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
    this.volume = 0.6;
    this.effects = true; // the camera and collisions are heard, too
    this.knocks = true; // and collisions felt, where that is possible
    this.hushed = false; // a view inside another page keeps quiet
    try { Object.assign(this, JSON.parse(localStorage.getItem(KEY))); } catch { /* private window */ }
    const touches = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
    // Not only the first: a phone stops the sound when the page is left or a call comes in,
    // and often starts it again only from a touch.
    const touch = (e) => { if (this.wanted && !this.sounding && !e.target.closest?.('#music')) this.sound(); };
    for (const type of touches) addEventListener(type, touch, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { this.moved = performance.now(); this.sound(); });
    addEventListener('pageshow', (e) => { if (e.persisted) this.sound(); });
  }

  /** On, though it may still have to wait for the first touch. The button shows this. */
  get wanted() { return this.on && !this.hushed; }
  get playing() { return !!this.ctx && this.wanted; }
  /** As far as the browser tells, and its clock shows. */
  get sounding() { return !!this.ctx && !this.stuck && this.ctx.state === 'running' && this.quick.state === 'running'; }

  /** Some browsers let a page they know play from the start. Find out, and do so. */
  async greet() {
    if (this.ctx || !this.wanted) return;
    const probe = new AudioContext();
    const may = await Promise.race([probe.resume().then(() => probe.state === 'running', () => false), new Promise((r) => { setTimeout(r, 1000, false); })]);
    probe.close().catch(() => {});
    if (may) this.sound(true);
  }

  set(state) {
    Object.assign(this, state);
    try { localStorage.setItem(KEY, JSON.stringify({ on: this.on, volume: this.volume, effects: this.effects, knocks: this.knocks })); } catch { /* private window */ }
    this.sound();
    this.changed();
  }

  toggle() { this.set({ on: !this.wanted }); }

  hush(on) { this.hushed = on; if (this.ctx || !on) this.sound(); this.changed(); }

  /** Make what is heard match what is wanted. */
  sound(may = navigator.userActivation?.isActive ?? true) {
    const want = this.wanted && !document.hidden;
    if (this.stuck && want && may) this.drop();
    if (!this.ctx) {
      if (!want || !may) return;
      this.ctx = new AudioContext({ latencyHint: 'playback' });
      this.band = new Band(this.ctx);
      // The music may come a little late, and is steadier for it. The camera may not.
      this.quick = new AudioContext({ latencyHint: 'interactive' });
      this.foley = new Foley(this.quick);
      this.next = this.ctx.currentTime + 0.1;
      this.moved = performance.now();
      this.changed();
    }
    const { ctx, band } = this;
    clearTimeout(this.rest);
    // Slider steps should sound even, so loudness follows the square.
    band.out.gain.cancelScheduledValues(ctx.currentTime);
    band.out.gain.setTargetAtTime(want ? this.volume ** 2 * FULL * (this.words ? LOW : 1) : 0, ctx.currentTime, this.words ? 0.2 : want ? 0.5 : document.hidden ? 0.04 : 0.25);
    this.words?.out.gain.setTargetAtTime(want ? Math.min(1, 1.5 * this.volume) : 0, ctx.currentTime, 0.05);
    this.foley.out.gain.setTargetAtTime(want && this.effects ? this.volume ** 2 * FULL : 0, this.quick.currentTime, 0.02);
    if (want) {
      ctx.resume().catch(() => {});
      this.quick.resume().catch(() => {});
      this.timer ??= (this.moved = performance.now(), setInterval(() => { this.compose(); this.listen(); }, 500));
      this.compose();
    } else {
      this.rest = setTimeout(() => { clearInterval(this.timer); this.timer = null; ctx.suspend().catch(() => {}); this.quick.suspend().catch(() => {}); }, document.hidden ? 200 : 1200); // a phone soon stops a page that is left
    }
  }

  /** Words, from a sound file, over the music, which makes room for them. */
  async say(data) {
    if (!this.sounding || !this.wanted) return;
    const { ctx } = this;
    const buffer = await ctx.decodeAudioData(data.slice(0)).catch(() => null);
    if (!buffer || ctx !== this.ctx) return;
    this.hold();
    const words = new AudioBufferSourceNode(ctx, { buffer });
    const out = new GainNode(ctx, { gain: 0 });
    words.connect(out).connect(ctx.destination);
    this.words = { words, out };
    words.onended = () => { if (this.words?.words === words) this.hold(); };
    this.sound(false);
    words.start(ctx.currentTime + 0.5); // when the music is lower
  }

  /** No more words. */
  hold() {
    if (!this.words) return;
    const { words, out } = this.words;
    this.words = null;
    out.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.05);
    words.stop((this.ctx?.currentTime ?? 0) + 0.3);
    this.sound(false);
  }

  /** A phone may say that it plays while nothing moves. Then stop and start it; if that is
   *  no help, the next touch makes it all anew. */
  listen() {
    const now = performance.now();
    const clocks = [this.ctx, this.quick].map((c) => c.currentTime);
    if (document.hidden || !this.wanted || clocks.every((c, i) => c !== this.clocks?.[i])) { this.moved = now; this.stuck = this.nudged = false; }
    this.clocks = clocks;
    if (now - this.moved > 900 && !this.nudged) {
      this.nudged = true;
      for (const c of [this.ctx, this.quick]) c.suspend().then(() => (this.wanted && !document.hidden ? c.resume() : null)).catch(() => {});
    }
    this.stuck = now - this.moved > 2400;
  }

  drop() {
    clearInterval(this.timer);
    clearTimeout(this.rest);
    for (const c of [this.ctx, this.quick]) c.close().catch(() => {});
    this.words = this.ctx = this.quick = this.band = this.foley = this.timer = this.clocks = null;
    this.stuck = this.nudged = false;
  }

  compose() {
    if (this.next < this.ctx.currentTime) this.next = this.ctx.currentTime + 0.1; // slept through a bar
    while (this.next < this.ctx.currentTime + AHEAD) { this.band.chord(this.next); this.next += BAR; }
  }

  /** The same music as a buffer, to be listened to or measured. */
  async render(seconds, sampleRate = 32000) {
    const ctx = new OfflineAudioContext(2, seconds * sampleRate, sampleRate);
    const band = new Band(ctx);
    band.out.gain.value = FULL;
    for (let t = 0; t < seconds; t += BAR) band.chord(t);
    return ctx.startRendering();
  }
}
