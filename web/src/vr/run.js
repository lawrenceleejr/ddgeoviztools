// A physics run. The beams cross ten thousand times a second, the background sparkles
// all the while, and now and then a muon and an antimuon do something worth keeping.
//
// How often each process comes is read off Figure 2 of arXiv:2508.06239, for 10 TeV and
// 2 × 10³⁵ cm⁻² s⁻¹: the lines in color, from the Z boson down to the WIMPs. It all happens
// in real time, by chance, as often as it would there: a Z boson about every second, a
// wino-like WIMP about every 38 minutes. Whoever does not want to wait can ask for one.
import { EventView, parseEvent, wave } from './event.js';
import { Event, dir, seedWith } from './generate.js';
import { formula, PROCESSES } from './quanta.js';
import { light } from './light.js';
import { Chart, Columns } from './histogram.js';

export const CROSSINGS = 3e4; // a second, in a ring of 10 km
const LUMINOSITY = 2e-4; // events a second for each fb
const STAY = [1.5, 7]; // s that an event stays at least: a common one, and one of those that hardly ever come
const LEAVE = 0.55; // s in which it goes
const RARE = 100; // fb
const APART = 0.35; // s from one flash to the next at least: never more than three in a second (WCAG 2.3.1)

const any = (a, b) => a + (b - a) * Math.random();
/** Two directions back to back, about: [eta, degrees] with a random angle around the beam. */
const facing = (eta, slack = 12) => { const a = any(0, 360); return [dir(any(-eta, eta), a), dir(any(-eta, eta), a + 180 + any(-slack, slack))]; };

const Zqq = (e) => { const [a, b] = facing(0.8, 30); e.jet(any(42, 60), a); e.jet(any(38, 55), b); e.soft(2); };
const Zmumu = (e) => { const [a, b] = facing(0.8, 30); e.addCharged('mu', any(42, 60), a, 1); e.addCharged('mu', any(40, 55), b, -1); e.soft(1); };
const Hbb = (e) => { const [a, b] = facing(0.7, 40); e.jet(any(60, 80), a); e.jet(any(52, 70), b); e.soft(2); };
const Haa = (e) => { const [a, b] = facing(0.8, 40); e.add('g', any(60, 78), a); e.add('g', any(55, 68), b); };
// Each has the whole energy of its beam and hardly bends.
const mumu = (e) => { const eta = any(0.7, 1.5); const a = any(0, 360); e.addCharged('mu', 5000, dir(eta, a), -1); e.addCharged('mu', 5000, dir(-eta, a + 180), 1); };
const WW = (e) => { const a = any(0, 360); e.addCharged('mu', any(45, 90), dir(any(-0.9, 0.9), a), -1); e.boson(any(120, 190), any(-0.6, 0.6), a + 190, 62); e.soft(2); };
const WWZ = (e) => { const a = any(0, 360); e.addCharged('mu', any(60, 110), dir(any(-0.8, 0.8), a), -1); e.boson(any(130, 190), any(-0.6, 0.6), a + 110, 64); e.boson(any(140, 200), any(-0.6, 0.6), a + 240, 70); };
const tt = (e) => { const a = any(0, 360); e.jet(any(70, 110), dir(any(-0.7, 0.7), a)); e.addCharged('mu', any(40, 80), dir(any(-0.7, 0.7), a + 55), -1); e.jet(any(70, 110), dir(any(-0.7, 0.7), a + 165)); e.boson(any(120, 170), any(-0.5, 0.5), a + 245, 72); };
const HH = (e) => { const a = any(0, 360); e.boson(any(130, 190), any(-0.6, 0.6), a, 115); e.boson(any(130, 190), any(-0.6, 0.6), a + 180, 115); };
/** Two that leave back to back and are lost `from` to `to` mm from the collision. */
const lost = (from, to) => (e) => { const eta = any(-0.6, 0.6); const a = any(0, 360); e.partner(dir(eta, a), -1, any(from, to), any(0.17, 0.24)); e.partner(dir(-eta, a + 180), 1, any(from, to), any(0.17, 0.24)); };

/** name, symbol, cross section in fb, and what is drawn for it: [process in quanta.js, how, how many, and
 *  which share of these decays is that one, if there are several]. Hadrons stand for 70 % of Z bosons and
 *  each kind of lepton for 3.4 %; b quarks for 58 % of Higgs bosons and photons for 0.23 %. */
export const SEEN = [
  ['Z Boson', 'Z', 3900, [['WW>Z>qq', Zqq, 4, 0.95], ['WW>Z>mumu', Zmumu, 1, 0.05]]],
  ['Higgs Boson', 'H', 865, [['WW>H>bb', Hbb, 2, 0.996], ['WW>H>aa', Haa, 1, 0.004]]],
  ['Two Muons', 'mu mu', 436, [['mumu>mumu', mumu, 2]]],
  ['Two W Bosons', 'W W', 429, [['WW>WW>munuqq', WW, 2]]],
  ['Two W and a Z', 'W W Z', 34, [['WW>WWZ', WWZ, 1]]],
  ['Top Quark Pair', 't tbar', 17.4, [['WW>tt', tt, 1]]],
  ['Two Higgs Bosons', 'H H', 3.25, [['WW>HH>bbbb', HH, 1]]],
  ['Wino-Like WIMP', 'W~', 2.19, [['mumu>wino', lost(60, 135), 1]]],
  ['Higgsino-Like WIMP', 'H~', 1.19, [['mumu>higgsino', lost(18, 45), 1]]],
].map(([name, symbol, fb, made]) => ({ name, symbol, fb, made, every: 1 / (fb * LUMINOSITY) }));
for (const s of SEEN.slice(7)) Object.assign(s, { hypothetical: true, note: 'It is dashed, as the detector does not see it.' });
/** How often a process comes, in words. However it decays: the rate is that of all of them. */
export const often = ({ name, every, hypothetical }, title) => (hypothetical ? `If it exists, there is one every ${spell(every)}.` : title === name ? `One every ${spell(every)}.` : `${name}: one every ${spell(every)}.`);

/** 1.3 s, 12 s, 5 min, 1 h 10 min. */
export function spell(s) {
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
const $ = (id) => document.getElementById(id);

export class Run {
  on = false;
  playing = false;
  clock = 0; // s, for what sparkles: it goes on during a pause
  since = 0; // that clock when data taking last began
  until = 1e9; // and when it stopped
  time = 0; // s of data taking
  kind = -1; // of SEEN: what the words are about
  view = null; // and that event, or the last one
  seen = []; // those that can be seen: { kind, view, age, going }, the last one last
  pool = []; // [kind, view]
  frames = 0;
  past = [];
  flash = Infinity; // s since the last one

  constructor(app) {
    this.app = app;
    this.counts = SEEN.map(() => 0);
    this.todo = [];
    for (let n = 0; n < 4; n++) SEEN.forEach(({ made }, kind) => made.forEach(([process, draw, many]) => { if (n < many) this.todo.push([kind, process, draw]); }));
    this.columns = new Columns($('r-chart'), SEEN, (kind) => this.show(kind, true));
    this.chart = new Chart(SEEN); // for a headset
    app.scene.add(this.chart);
    $('physics').onclick = () => this.start();
    $('r-play').onclick = () => this.play();
    $('r-end').onclick = () => this.end();
  }

  start() {
    const { app } = this;
    if (this.on) return;
    app.tour.end();
    app.inside.leave(true);
    app.options.toggle(false);
    if (app.opening) app.setCut(90);
    this.saved = app.showEvent;
    app.showEvent = true;
    this.on = true;
    this.playing = false;
    this.time = 0;
    this.kind = -1;
    this.view = null;
    this.told = 0;
    this.seen = [];
    this.past = [];
    this.counts.fill(0);
    light.uFront.value = 1e9;
    this.flash = Infinity;
    light.uKick.value = app.calm.matches ? 0 : 1;
    app.bib.shuffle();
    this.play(true);
    app.showCurrent();
    app.running(true);
    this.tell();
    if (app.renderer.xr.isPresenting && !app.ride?.on) app.toggleChart(true); // the numbers, beside the detector
  }

  /** Everything as it was before. */
  end() {
    const { app } = this;
    if (!this.on) return;
    this.on = this.playing = false;
    this.seen = [];
    for (const [, view] of this.pool) view.visible = false;
    this.chart.visible = false;
    app.showEvent = this.saved;
    app.relax();
    app.running(false);
    app.showCurrent();
  }

  /** Take data, or pause: the background dies away, and one event stays. */
  play(on = !this.playing) {
    if (!this.on || on === this.playing || (on && this.app.inside.on)) return;
    this.playing = on;
    if (on) { this.since = this.clock; this.until = 1e9; } else { this.until = this.clock; this.keep(); this.app.relax(); }
    const b = $('r-play');
    b.classList.toggle('paused', !on);
    b.setAttribute('aria-label', on ? 'Pause the run' : 'Resume the run');
    b.title = on ? 'Pause (space)' : 'Resume (space)';
    this.offer();
    this.app.changed();
  }

  /** The last one, or a rare one that is still there. */
  keep() {
    const left = this.seen.filter((e) => !e.going);
    const best = left.find((e) => e.view === this.view && SEEN[e.kind].fb < RARE) ?? left.at(-1) ?? this.seen.at(-1);
    if (!best) return;
    for (const e of this.seen) e.going ||= e === best ? 0 : 1e-3;
    best.going = best.view.tail = 0;
    this.seen = [...this.seen.filter((e) => e !== best), best];
    [this.kind, this.view] = [best.kind, best.view];
    this.tell();
  }

  step(dt, glow = false) {
    this.clock += dt * (this.app.calm.matches ? 0.3 : 1);
    if (this.todo.length && !(this.frames = (this.frames + 1) % 3)) this.make(); // now and then, as each takes a moment
    this.seen.forEach((e, i) => {
      const last = i === this.seen.length - 1;
      e.age += dt;
      if (this.playing && !last && e.age > STAY[SEEN[e.kind].fb < RARE ? 1 : 0]) e.going ||= 1e-3;
      if (e.going) {
        // It leaves the way it came, from the middle outwards.
        e.going += dt / LEAVE;
        e.view.tail = this.app.calm.matches ? 0 : 12 * e.going ** 2 + 60 * e.going ** 6;
      }
      e.view.update(dt, glow, false);
    });
    light.uFront.value = wave(this.flash += dt); // of the last event that came with a flash
    if (this.seen.some((e) => e.going >= 1)) { this.seen = this.seen.filter((e) => e.going < 1); this.place(); }
    if (this.playing) {
      this.time += dt;
      SEEN.forEach(({ every }, kind) => {
        if (Math.random() < 1 - Math.exp(-dt / every)) { this.counts[kind]++; this.show(kind); }
      });
      // Words need longer to be read than some events are there.
      this.told += dt;
      const last = this.seen.at(-1);
      if (last && last.view !== this.view && this.told > (SEEN[this.kind].fb < RARE ? 7 : 1.2)) this.about(last);
    }
    this.chart.update(this.counts, this.kind, dt, this.time * CROSSINGS);
    if (this.app.options.isOpen) this.columns.update(this.counts, this.kind, dt);
    this.tick();
  }

  /** Make the events one by one while there is nothing else to do, so that the first seconds of a run do not stutter. */
  prepare() {
    const later = window.requestIdleCallback ?? ((f) => setTimeout(() => f({ timeRemaining: () => 50 }), 300));
    const next = (idle) => {
      if (!this.todo.length) return;
      if (idle.timeRemaining() > 8 && !this.on && !this.app.renderer.xr.isPresenting && !this.app.opening) this.make();
      setTimeout(() => later(next), 200);
    };
    setTimeout(() => later(next), 4000);
  }

  make(at = 0) {
    const [[kind, process, draw]] = this.todo.splice(at, 1);
    seedWith(Math.floor(Math.random() * 2 ** 31));
    const e = new Event(SEEN[kind].name, process);
    draw(e);
    const view = new EventView(parseEvent(e.json(0), 0.065));
    view.visible = false;
    this.app.world.add(view);
    this.pool.push([kind, view]);
  }

  /** A collision of this kind, now. */
  show(kind, asked = false) {
    while (!this.pool.some(([k]) => k === kind)) this.make(Math.max(0, this.todo.findIndex(([k]) => k === kind)));
    // By chance, as often as it decays that way. One that was asked for may be any of them.
    const { made } = SEEN[kind];
    let dice = Math.random();
    const way = !asked && made.length > 1 ? made.find(([, , , share]) => (dice -= share) < 0)?.[0] : null;
    const these = this.pool.filter(([k, v]) => k === kind && (!way || v.event.process === way)).map(([, v]) => v);
    const all = these.length ? these : this.pool.filter(([k]) => k === kind).map(([, v]) => v);
    const free = all.filter((v) => !this.seen.some((e) => e.view === v));
    const from = free.length ? free : all;
    this.put(kind, from[Math.floor(Math.random() * from.length)], asked);
  }

  put(kind, view, asked = false) {
    const { app } = this;
    this.seen = this.seen.filter((e) => e.view !== view);
    if (!this.playing) for (const e of this.seen) e.going ||= 1e-3;
    const e = { kind, view, age: 0, going: 0 };
    this.seen.push(e);
    this.past = [...this.past.slice(-30), [kind, view]];
    view.play(false);
    // So soon after another it comes without a flash, and the light goes on with the one before.
    if (this.flash < APART) light.uFront.value = wave(this.flash); else this.flash = 0;
    this.place();
    // A rare one is talked about at once, and so is one that was asked for.
    if (asked || !this.playing || this.kind < 0 || kind > this.kind) this.about(e);
    if (app.inside.on) app.inside.show(); else if (app.showEvent) app.collide();
  }

  about({ kind, view }) {
    const same = this.kind === kind && this.view?.event.process === view.event.process;
    [this.kind, this.view, this.told] = [kind, view, 0];
    if (!same) this.tell();
  }

  /** Any one, or back to the one before. That stops the run, to look at it. */
  go(d) {
    this.play(false);
    if (d > 0) { this.show(Math.floor(Math.random() * SEEN.length), true); return; }
    if (this.past.length < 2) return;
    this.past.pop();
    this.put(...this.past.pop());
  }

  /** Which of the events can be seen. */
  place() { for (const [, view] of this.pool) view.visible = this.app.showEvent && this.seen.some((e) => e.view === view); }

  tick() {
    const n = Math.floor(this.time * 8) * (CROSSINGS / 8); // eight times a second: each change is laid out and drawn
    if (n === this.said || this.app.renderer.xr.isPresenting) return;
    this.said = n;
    $('r-crossings').textContent = n.toLocaleString('en-US');
  }

  /** What is seen now, in words. */
  tell() {
    const { app, kind } = this;
    if (app.renderer.xr.isPresenting) { app.panel.tellRun(); return; }
    const seen = SEEN[kind];
    const process = this.view && PROCESSES[this.view.event.process];
    $('r-head').textContent = process ? process.name : 'The Beams Collide';
    $('r-formula').innerHTML = process ? formula(process.formula) : '';
    $('r-note').textContent = seen ? `${often(seen, process.name)} ${seen.note ?? ''}` : 'Most crossings leave nothing but background.';
    this.offer();
    this.said = null;
    this.tick();
  }

  /** A pause is the time to look at the collision itself. */
  offer() { $('r-inside').hidden = this.playing || !this.view; }
}
