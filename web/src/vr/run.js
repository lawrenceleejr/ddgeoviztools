// A physics run. The beams cross ten thousand times a second, the background sparkles
// all the while, and now and then a muon and an antimuon do something worth keeping.
//
// How often each process comes is read off Figure 2 of arXiv:2508.06239, for 10 TeV and
// 2 × 10³⁵ cm⁻² s⁻¹: the lines in color, from the Z boson down to the WIMPs. A wino-like
// WIMP comes every 38 minutes, so the time of the beams goes 600 times as fast as ours.
// All events of that time are counted. Every few seconds one of them is shown, and the
// rare ones are more likely to be chosen than the common ones.
import { EventView, parseEvent } from './event.js';
import { Event, dir, seedWith } from './generate.js';
import { formula, PROCESSES } from './quanta.js';
import { light } from './light.js';
import { Chart, Columns, clock } from './histogram.js';

export const FASTER = 600; // than in reality
const LUMINOSITY = 2e-4; // events a second for each fb
const EVEN = 0.3; // which one is shown. 1: as they come, 0: all kinds equally often
const FIRST = 1.4; // s until the first
const GAP = [3.6, 6]; // s from one to the next
const LEAVE = 0.55; // s in which one makes room for the next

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
const WWZ = (e) => { const a = any(0, 360); e.addCharged('mu', any(60, 110), dir(any(-0.8, 0.8), a), -1); e.boson(any(130, 190), any(-0.6, 0.6), a + 110, 50); e.boson(any(140, 200), any(-0.6, 0.6), a + 240, 48); };
const tt = (e) => { const a = any(0, 360); e.jet(any(70, 110), dir(any(-0.7, 0.7), a)); e.addCharged('mu', any(40, 80), dir(any(-0.7, 0.7), a + 55), -1); e.jet(any(70, 110), dir(any(-0.7, 0.7), a + 165)); e.boson(any(120, 170), any(-0.5, 0.5), a + 245, 56); };
const HH = (e) => { const a = any(0, 360); e.boson(any(130, 190), any(-0.6, 0.6), a, 75); e.boson(any(130, 190), any(-0.6, 0.6), a + 180, 75); };
/** Two that leave back to back and are lost `from` to `to` mm from the collision. */
const lost = (from, to) => (e) => { const eta = any(-0.6, 0.6); const a = any(0, 360); e.partner(dir(eta, a), -1, any(from, to), any(0.17, 0.24)); e.partner(dir(-eta, a + 180), 1, any(from, to), any(0.17, 0.24)); };

/** name, symbol, cross section in fb, and what is drawn for it: [process in quanta.js, how, how many]. */
export const SEEN = [
  ['Z boson', 'Z', 3900, [['WW>Z>qq', Zqq, 3], ['WW>Z>mumu', Zmumu, 1]]],
  ['Higgs boson', 'H', 865, [['WW>H>bb', Hbb, 2], ['WW>H>aa', Haa, 1]]],
  ['Two muons', 'mu mu', 436, [['mumu>mumu', mumu, 2]]],
  ['Two W bosons', 'W W', 429, [['WW>WW>munuqq', WW, 2]]],
  ['Two W and a Z', 'W W Z', 34, [['WW>WWZ', WWZ, 1]]],
  ['Top quark pair', 't tbar', 17.4, [['WW>tt', tt, 1]]],
  ['Two Higgs bosons', 'H H', 3.25, [['WW>HH>bbbb', HH, 1]]],
  ['Wino-like WIMP', 'W~', 2.19, [['mumu>wino', lost(60, 135), 1]]],
  ['Higgsino-like WIMP', 'H~', 1.19, [['mumu>higgsino', lost(18, 45), 1]]],
].map(([name, symbol, fb, made]) => ({ name, symbol, fb, made, every: 1 / (fb * LUMINOSITY) }));
SEEN[7].note = SEEN[8].note = 'The WIMPs are drawn dashed. The detector does not see them.';

/** 1.3 s, 12 s, 5 min, 1 h 10 min. */
export function spell(s) {
  if (s < 10) return `${s.toFixed(1)} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
/** How many, when there are `mean` on average. */
function poisson(mean) {
  if (mean > 40) return Math.max(0, Math.round(mean + Math.sqrt(mean) * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())));
  let n = -1;
  for (let left = mean; left >= 0; n++) left += Math.log(1 - Math.random());
  return n;
}

const $ = (id) => document.getElementById(id);

export class Run {
  on = false;
  playing = false;
  clock = 0; // s, for what sparkles: it goes on during a pause
  since = 0; // that clock when data taking last began
  until = 1e9; // and when it stopped
  time = 0; // s of data taking, as the beams have it
  kind = -1; // of SEEN, what is shown
  view = null;
  pool = []; // [kind, view]
  past = [];

  constructor(app) {
    this.app = app;
    this.counts = SEEN.map(() => 0); // that happened
    this.shown = SEEN.map(() => 0);
    this.todo = [];
    for (let n = 0; n < 3; n++) SEEN.forEach(({ made }, kind) => made.forEach(([process, draw, many]) => { if (n < many) this.todo.push([kind, process, draw]); }));
    this.columns = new Columns($('r-chart'), SEEN, (kind) => this.show(kind));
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
    this.past = [];
    this.counts.fill(0);
    this.shown.fill(0);
    this.wait = FIRST;
    light.uTail.value = 0;
    light.uKick.value = app.calm.matches ? 0 : 1;
    app.bib.shuffle();
    this.play(true);
    app.showCurrent();
    app.running(true);
    this.tell();
  }

  /** Everything as it was before. */
  end() {
    const { app } = this;
    if (!this.on) return;
    this.on = this.playing = false;
    light.uTail.value = 0;
    for (const [, view] of this.pool) view.visible = false;
    this.chart.visible = false;
    app.showEvent = this.saved;
    app.running(false);
    app.showCurrent();
  }

  /** Take data, or pause: the background dies away and the last event stays. */
  play(on = !this.playing) {
    if (!this.on || on === this.playing || (on && this.app.inside.on)) return;
    this.playing = on;
    if (on) { this.since = this.clock; this.until = 1e9; } else { this.until = this.clock; light.uTail.value = 0; }
    if (on && this.view) this.wait = Math.max(this.wait, 1.5);
    $('r-play').textContent = on ? 'Pause' : 'Resume';
    this.app.changed();
  }

  step(dt) {
    this.clock += dt * (this.app.calm.matches ? 0.3 : 1);
    if (this.todo.length) this.make(); // one a frame
    if (this.playing) this.take(dt);
    this.chart.update(this.counts, this.kind, dt, this.time / 60);
    this.columns.update(this.counts, this.kind, dt);
  }

  take(dt) {
    this.time += dt * FASTER;
    SEEN.forEach(({ every }, i) => { this.counts[i] += poisson((dt * FASTER) / every); });
    this.wait -= dt;
    if (this.view && this.wait < LEAVE) {
      // It leaves the way it came, from the middle outwards.
      const x = 1 - this.wait / LEAVE;
      light.uTail.value = this.app.calm.matches ? 0 : 12 * x * x + 60 * x ** 6;
    }
    if (this.wait <= 0) { const kind = this.pick(); if (kind >= 0) this.show(kind); }
    this.tick();
  }

  make(at = 0) {
    const [[kind, process, draw]] = this.todo.splice(at, 1);
    seedWith(Math.floor(Math.random() * 2 ** 31));
    const e = new Event(SEEN[kind].name, process);
    draw(e);
    const view = new EventView(parseEvent(e.json(0)));
    view.visible = false;
    this.app.world.add(view);
    this.pool.push([kind, view]);
  }

  /** Of those that have happened one that can be shown, by chance; -1 if there is none. */
  pick() {
    const ready = SEEN.map((s, i) => (this.counts[i] > this.shown[i] && this.pool.some(([k]) => k === i) ? s.fb ** EVEN : 0));
    let u = Math.random() * ready.reduce((a, b) => a + b, 0);
    return ready.findIndex((w) => { u -= w; return w && u <= 0; });
  }

  /** A collision of this kind, now. */
  show(kind) {
    while (!this.pool.some(([k]) => k === kind)) this.make(Math.max(0, this.todo.findIndex(([k]) => k === kind)));
    const all = this.pool.filter(([k]) => k === kind);
    const fresh = all.filter(([, v]) => v !== this.view);
    const list = fresh.length ? fresh : all;
    this.shown[kind]++;
    this.counts[kind] = Math.max(this.counts[kind], this.shown[kind]); // one that was asked for before it came
    this.put(list[Math.floor(Math.random() * list.length)]);
    this.past.push([kind, this.view]);
    if (this.past.length > 50) this.past.shift();
  }

  put([kind, view]) {
    const { app } = this;
    this.kind = kind;
    this.view = view;
    this.wait = any(...GAP);
    light.uTail.value = 0;
    this.place();
    view.play(false);
    if (app.inside.on) app.inside.show(); else if (app.showEvent) app.collide();
    this.tell();
  }

  /** The next one, or back to the one before, which stops the run to look at it. */
  go(d) {
    if (d > 0) { this.show(Math.max(0, this.pick())); return; }
    if (this.past.length < 2) return;
    this.play(false);
    this.past.pop();
    this.put(this.past.at(-1));
  }

  /** Which of the events can be seen. */
  place() { for (const [, view] of this.pool) view.visible = view === this.view && this.app.showEvent; }

  tick() {
    const words = clock(this.time / 60);
    if (words === this.said || this.app.renderer.xr.isPresenting) return;
    this.said = words;
    $('r-time').textContent = words;
    $('r-lumi').textContent = (this.time * LUMINOSITY).toFixed(1);
  }

  /** What is seen now, in words. */
  tell() {
    const { app, kind } = this;
    if (app.renderer.xr.isPresenting) { app.panel.tellRun(); return; }
    const seen = SEEN[kind];
    const process = this.view && PROCESSES[this.view.event.process];
    $('r-head').textContent = process ? process.name : 'The beams collide';
    $('r-formula').innerHTML = process ? formula(process.formula) : '';
    $('r-note').textContent = seen ? `One every ${spell(seen.every)}. ${seen.note ?? ''}` : 'Most crossings leave nothing but background.';
    this.said = null;
    this.tick();
  }
}
