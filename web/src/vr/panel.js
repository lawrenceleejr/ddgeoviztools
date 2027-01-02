// The in-headset panel: text only, one canvas texture that is redrawn when
// something changes and never otherwise. What is pointed at lights up by a shape of
// its own, so pointing around costs no texture upload.
import {
  CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Vector3, Matrix4,
  LinearMipmapLinearFilter, DoubleSide, Shape, ShapeGeometry, BufferGeometry, BufferAttribute,
} from 'three';
import { COLORS } from './event.js';
import { SPEAKER } from './music.js';
import { STOPS } from './tour.js';
import { drawFormula, PROCESSES } from './quanta.js';
import { SEEN, often } from './run.js';

const TOTAL = STOPS.length;
const W = 560;
const H = 790;
const L = 36; // margin
const ROUND = 34; // corners of the panel
const FOOT = H - 54; // where the words of the last row of buttons stand
const DPR = 2;
const M = 0.001; // metres per canvas unit
const INK = '#f5eee6';
const DIM = '#8f877f';
const SANS = 'Inter, sans-serif';
const MONO = '"IBM Plex Mono", monospace';

const [PLAY, PAUSE, STOP] = ['M8 5.5v13l11-6.5z', 'M9 6v12M15 6v12', 'M6.5 6.5h11v11h-11z'];
const LIVE = [W - 2 * L, 128]; // what a physics run is showing
const REST = 0.4; // opacity of the bar when nobody points at it

export function pill(w, h) {
  const r = h / 2;
  return new Shape().moveTo(-w / 2 + r, -r).lineTo(w / 2 - r, -r).absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2).lineTo(-w / 2 + r, r).absarc(-w / 2 + r, 0, r, Math.PI / 2, 1.5 * Math.PI);
}

const CORNER = 8; // steps in a rounded corner

/** A rectangle with rounded corners whose size can change without new buffers. */
class Rounded extends BufferGeometry {
  constructor() {
    super();
    const n = 4 * (CORNER + 1);
    this.setAttribute('position', new BufferAttribute(new Float32Array((n + 1) * 3), 3));
    this.setIndex(Array.from({ length: n }, (_, i) => [0, i + 1, ((i + 1) % n) + 1]).flat());
  }

  size(w, h, r) {
    const { position } = this.attributes;
    for (let k = 0, i = 1; k < 4; k++) {
      const [x, y] = [[1, 1], [-1, 1], [-1, -1], [1, -1]][k];
      for (let j = 0; j <= CORNER; j++, i++) {
        const a = ((k + j / CORNER) * Math.PI) / 2;
        position.setXY(i, x * (w / 2 - r) + r * Math.cos(a), y * (h / 2 - r) + r * Math.sin(a));
      }
    }
    position.needsUpdate = true;
  }
}

export class Panel extends Group {
  constructor(app) {
    super();
    this.app = app;
    this.list = [];
    this.hover = null;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W * DPR;
    this.canvas.height = H * DPR;
    this.tex = new CanvasTexture(this.canvas);
    this.tex.colorSpace = 'srgb';
    this.tex.minFilter = LinearMipmapLinearFilter;
    this.tex.anisotropy = 4;
    this.face = new Mesh(new PlaneGeometry(W * M, H * M), new MeshBasicMaterial({ map: this.tex, side: DoubleSide, alphaTest: 0.02, forceSinglePass: true }));
    this.glow = new Mesh(new Rounded(), new MeshBasicMaterial({ color: 0xffffff, opacity: 0.13, depthWrite: false }));
    this.glow.frustumCulled = false;
    this.glow.visible = false;

    // Frame rate has its own tiny texture; it changes once a second.
    this.fpsCanvas = document.createElement('canvas');
    this.fpsCanvas.width = 256;
    this.fpsCanvas.height = 48;
    this.fpsTex = new CanvasTexture(this.fpsCanvas);
    this.fpsTex.colorSpace = 'srgb';
    this.fps = new Mesh(new PlaneGeometry(128 * M, 24 * M), new MeshBasicMaterial({ map: this.fpsTex }));
    this.fps.position.set((W / 2 - L - 61) * M, (H / 2 - FOOT + 5) * M, 0.0008);
    this.add(this.face, this.glow, this.fps);
    // So has what a physics run is showing, which changes every few seconds.
    this.liveCanvas = document.createElement('canvas');
    this.liveCanvas.width = LIVE[0] * DPR;
    this.liveCanvas.height = LIVE[1] * DPR;
    this.liveTex = new CanvasTexture(this.liveCanvas);
    this.liveTex.colorSpace = 'srgb';
    this.liveTex.anisotropy = 4;
    this.live = new Mesh(new PlaneGeometry(LIVE[0] * M, LIVE[1] * M), new MeshBasicMaterial({ map: this.liveTex }));
    this.live.position.set(0, (H / 2 - 74 - LIVE[1] / 2) * M, 0.0008);
    this.live.visible = false;
    this.add(this.live);
    // The bar under it is a handle, as windows have in a headset.
    this.bar = new Mesh(new ShapeGeometry(pill(0.15, 0.011), 8), new MeshBasicMaterial({ color: 0xf5eee6, opacity: REST, side: DoubleSide, forceSinglePass: true }));
    this.bar.position.set(0, (-H / 2 - 26) * M, 0);
    this.add(this.bar);
    // Labels are drawn over the scene; the panel is drawn over them.
    for (const m of this.children) { m.material.transparent = true; m.renderOrder = m === this.face ? 2 : 3; }
    this.ray = new Raycaster();
    this.point = new Vector3();
    this.inv = new Matrix4();
    this.setFps(0);
    this.draw();
  }

  /** Something has changed. It is drawn when it is next looked at, and once, however much there was. */
  draw() { this.stale = true; }

  fresh() { if (this.stale) this.paint(); }

  /** What can be pressed. */
  get targets() { this.fresh(); return this.list; }

  paint() {
    this.stale = false;
    const { app } = this;
    const c = this.canvas.getContext('2d');
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.clearRect(0, 0, W, H);
    // A slab of matte glass: a little lighter towards the top, with a bright upper edge.
    const down = (stops) => { const g = c.createLinearGradient(0, 0, 0, H); stops.forEach((v, k) => g.addColorStop(k / (stops.length - 1), v)); return g; };
    c.beginPath();
    c.roundRect(1, 1, W - 2, H - 2, ROUND);
    c.fillStyle = down(['#1d1c1c', '#141414', '#101011']);
    c.fill();
    c.beginPath();
    c.roundRect(1.75, 1.75, W - 3.5, H - 3.5, ROUND - 0.75);
    c.lineWidth = 1.5;
    c.strokeStyle = down(['rgba(255,244,230,0.42)', 'rgba(255,244,230,0.14)', 'rgba(255,244,230,0.10)']);
    c.stroke();
    this.list = [];
    const text = (s, x, y, { size = 20, color = INK, font = SANS, weight = 400, align = 'left' } = {}) => {
      c.font = `${weight} ${size}px ${font}`;
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = 'alphabetic';
      c.fillText(s, x, y);
      return c.measureText(s).width;
    };
    /** Words to press. `x`: where they start, or for a `box`, of width `w`, where that does.
     *  `lit`: the choice that is in force. `swatch`: a colour in front of them. */
    const button = (id, s, x, y, run, { on = true, w = 0, box = false, lit = false, swatch = null } = {}) => {
      c.font = `500 21px ${SANS}`;
      const tw = c.measureText(s).width;
      const pad = 13;
      const wide = box ? w : (w || tw) + 2 * pad;
      const left = box ? x : x - pad;
      const mark = [left, y - 27, wide, 40, 13]; // what lights up
      if (box || lit) {
        c.beginPath();
        c.roundRect(...mark);
        c.fillStyle = lit ? 'rgba(255,244,230,0.17)' : `rgba(255,244,230,${on ? 0.09 : 0.03})`;
        c.fill();
      }
      if (swatch) {
        c.beginPath();
        c.roundRect(x + 0.75, y - 14.25, 13.5, 13.5, 4);
        c.fillStyle = c.strokeStyle = swatch;
        c.lineWidth = 1.5;
        c.globalAlpha = on ? 1 : 0.45;
        if (on) c.fill();
        c.stroke(); // hollow: not shown
        c.globalAlpha = 1;
      }
      text(s, box ? x + (w - tw) / 2 : x + (swatch ? 26 : 0), y, { color: on ? INK : DIM, size: 21, weight: 500 });
      this.list.push({ id, x: left, y: y - 31, w: wide, h: 48, run, mark });
    };
    const key = (id, d, x, y, run) => { // a button with a sign on it
      button(id, '', x, y, run, { box: true, w: 46 });
      c.save();
      c.translate(x + 23 - 15, y - 7 - 15);
      c.scale(1.25, 1.25);
      c.fillStyle = c.strokeStyle = INK;
      c.lineWidth = d === PAUSE ? 2.5 : 1.5;
      c.lineCap = c.lineJoin = 'round';
      const path = new Path2D(d);
      if (d !== PAUSE) c.fill(path);
      c.stroke(path);
      c.restore();
    };
    const rule = (y) => { c.fillStyle = 'rgba(255,244,230,0.12)'; c.fillRect(L, y, W - 2 * L, 1); };

    if (app.kiosk?.asking) { this.live.visible = false; this.drawAsk(c, text, button); return; }
    if (app.tour?.on) { this.live.visible = false; this.drawTour(c, text, button, rule); return; }
    this.live.visible = false;
    if (app.inside.immerse.on) { this.drawInside(c, text, button, rule); return; }
    const row = (title, y, options) => {
      text(title, L, y, { size: 16, color: DIM });
      let x = 138;
      for (const [id, s, lit, run] of options) {
        button(id, s, x, y, run, { on: lit !== false, lit: lit === true });
        c.font = `500 21px ${SANS}`;
        x += c.measureText(s).width + 28;
      }
    };
    const cutRow = (y) => row('Cutaway', y, [0, 45, 90, 135, 180].map((d) => [`cut${d}`, `${d}°`, app.cut === d, () => app.setCut(d)]));
    const scaleRow = (y) => row('Scale', y, [
      // Over your own room there is only the model: at its real size it would run through the walls.
      ...(app.roomy ? [] : [['life', 'Life-size', app.scaleName === 'life', () => app.place('life')]]),
      ['table', 'Table-top 1:10', app.scaleName === 'table', () => app.place('table')],
      ['micro', 'Collision', false, () => app.inside.immerse.toggle(true)],
    ]);
    if (app.run?.on) { this.drawRun(c, text, button, rule, [cutRow, scaleRow, key]); return; }
    const ev = app.event;
    if (ev) {
      text(`Event ${app.eventIndex + 1} of ${app.events.length}`, L, 60, { size: 28, weight: 500 });
      text(app.eventName, W - L, 60, { size: 15, color: DIM, align: 'right' });
      let x = L;
      const stat = (n, unit, color) => {
        x += text(String(n), x, 96, { size: 19, font: MONO, color }) + 7;
        x += text(unit, x, 96, { size: 17, color: DIM }) + 22;
      };
      stat(ev.tracks, 'tracks', INK);
      stat(ev.hits.length, 'hits', COLORS.hit);
      stat(ev.energy.toFixed(0), 'GeV', COLORS.hit);
      text(ev.title.slice(0, 26), W - L, 96, { size: 17, align: 'right' });
      x = L;
      for (const [s, color] of [['positive', COLORS.positive], ['negative', COLORS.negative], ['neutral', COLORS.neutral]]) {
        x += text(s, x, 124, { size: 16, color }) + 16;
      }
      button('prev', '‹', L, 172, () => app.stepEvent(-1), { box: true, w: 46 });
      button('next', '›', L + 54, 172, () => app.stepEvent(1), { box: true, w: 46 });
      key('physics', PLAY, L + 108, 172, () => app.run.start());
      text('Press play to start', L + 166, 162, { size: 15, color: DIM });
      text('a physics run', L + 166, 181, { size: 15, color: DIM });
      button('tour', 'Explore MAIA', W - L - 150, 172, () => app.tour.start(), { box: true, w: 150 });
    } else {
      text('No event loaded', L, 60, { size: 28, weight: 500, color: DIM });
    }
    rule(204);

    cutRow(244);
    scaleRow(292);
    const { wanted, volume } = app.music ?? { volume: 0 };
    row('Music', 340, [
      ['music', '      ', null, () => app.music.toggle()],
      ...[25, 50, 75, 100].map((v) => [`vol${v}`, `${v}%`, Math.round(volume * 100) === v, () => app.music.set({ volume: v / 100 })]),
    ]);
    c.save();
    c.translate(136, 318);
    c.scale(1.25, 1.25);
    c.strokeStyle = INK;
    c.lineWidth = 1.5;
    c.lineCap = c.lineJoin = 'round';
    for (const d of [SPEAKER[0], SPEAKER[wanted ? 1 : 2]]) c.stroke(new Path2D(d));
    c.restore();
    rule(368);

    button('whole', 'Show detector', L, 410, () => app.toggleDetector(), { on: app.showDetector, w: 212, swatch: INK });
    button('all', 'Select all', L + 250, 410, () => app.choose(app.groups.map(() => true)), { box: true, w: 124, on: !app.groups.every((_, i) => app.sees(i)) });
    const items = [
      ...app.groups.map((g, i) => [`g${i}`, g.label, app.sees(i), () => app.toggleGroup(i), `rgb(${g.rgb})`]),
      ['lattice', 'Accelerator', app.showLattice, () => app.toggleLattice(), 'rgb(116, 128, 146)'],
      ['event', 'Event', app.showEvent, () => app.toggleEvent(), COLORS.hit],
      ['labels', 'Detector labels', app.showLabels, () => app.toggleLabels(), INK],
    ];
    const rows = Math.ceil(items.length / 2);
    items.forEach(([id, s, on, run, color], i) => {
      button(id, s, L + Math.floor(i / rows) * 250, 456 + (i % rows) * 42, run, { on, w: 212, swatch: color });
    });

    if (app.logo) c.drawImage(app.logo, W - L - 44, 616, 44, 54);

    this.foot(text, button, rule);
    this.finish();
  }

  /** The last row, the same wherever one is. */
  foot(text, button, rule) {
    const { app } = this;
    rule(FOOT - 46);
    button('home', 'Recenter', L, FOOT, () => { app.spots = {}; app.place(app.scaleName); }, { box: true, w: 124 });
    button('hide', 'Hide', L + 134, FOOT, () => app.togglePanel(false), { box: true, w: 82 });
    app.kiosk ? button('exit', 'Restart', L + 226, FOOT, () => app.kiosk.show(), { box: true, w: 82 }) : button('exit', 'Exit', L + 226, FOOT, () => app.exit(), { box: true, w: 82 }); // or the session would be over for the next visitor, too
    if (!app.kiosk) button('ride', 'Ride', L + 318, FOOT, () => app.startRide(), { box: true, w: 82 });
    this.credit(text);
  }

  credit(text) {
    if (this.app.input?.handy) text('Hold up a hand to see what it can do', L, H - 17, { size: 13, color: DIM });
    else if (this.app.input?.hands.some((h) => h.real.visible)) text('Hold up a controller to see its buttons', L, H - 17, { size: 13, color: DIM });
    text('arXiv:2502.00181 · Lawrence Lee (UTK)', W - L, H - 17, { size: 11, color: DIM, align: 'right' });
  }

  finish() {
    this.tex.needsUpdate = true;
    this.setHover(this.targets.find((t) => t.id === this.hover?.id) ?? null, true);
  }

  /** Words over as many lines as they need. Returns where the next line would be. */
  wrap(c, text, s, y, step, o) {
    let line = '';
    for (const word of s.split(' ')) {
      c.font = `${o.weight ?? 400} ${o.size}px ${SANS}`;
      if (line && c.measureText(`${line} ${word}`).width > W - 2 * L) { text(line, L, y, o); y += step; line = word; } else line = line ? `${line} ${word}` : word;
    }
    text(line, L, y, o);
    return y + step;
  }

  /** Beside the collision itself: what happens in it. */
  drawInside(c, text, button, rule) {
    const { app } = this;
    const { name, formula, text: words } = app.inside.quanta.process;
    text(app.run.on ? 'Physics Run, Paused' : `Event ${app.eventIndex + 1} of ${app.events.length}`, L, 58, { size: 17, color: DIM });
    let y = this.wrap(c, text, name, 108, 42, { size: 34, weight: 500 });
    c.fillStyle = INK;
    c.textAlign = 'left';
    drawFormula(c, formula, L, y + 14, 30);
    y += 76;
    if (this.told) y = this.wrap(c, text, words, y, 32, { size: 22 }) + 10;
    button('more', this.told ? 'Less' : 'More info', L, y, () => { this.told = !this.told; this.draw(); }, { on: false });
    rule(FOOT - 122);
    button('prev', '‹ Previous', L, FOOT - 76, () => app.stepEvent(-1), { box: true, w: 132 });
    button('next', 'Next ›', L + 142, FOOT - 76, () => app.stepEvent(1), { box: true, w: 104 });
    button('back', 'Back to the detector', L + 256, FOOT - 76, () => app.inside.immerse.toggle(false), { box: true, w: 232 });
    this.foot(text, button, rule);
    this.finish();
  }

  /** During a physics run: what has just been seen, and a button for each kind of event. */
  drawRun(c, text, button, rule, [cutRow, scaleRow, key]) {
    const { run } = this.app;
    text(run.playing ? 'Physics Run' : 'Physics Run, Paused', L, 58, { size: 17, color: DIM });
    text('in real time', W - L, 58, { size: 15, color: DIM, align: 'right' });
    this.live.visible = true;
    this.tellRun();
    rule(216);
    text('Show One', L, 252, { size: 16, color: DIM });
    const rows = Math.ceil(SEEN.length / 2);
    SEEN.forEach(({ name }, i) => button(`see${i}`, name, L + Math.floor(i / rows) * 250, 292 + (i % rows) * 42, () => run.show(i, true), { w: 212 }));
    rule(492);
    cutRow(530);
    scaleRow(574);
    const y = FOOT - 60;
    key('pause', run.playing ? PAUSE : PLAY, L, y, () => run.play());
    key('over', STOP, L + 54, y, () => run.end());
    button('chart', 'Histogram', L + 108, y, () => this.app.toggleChart(), { box: true, w: 136, lit: run.chart.visible });
    this.foot(text, button, () => {});
    this.finish();
  }

  /** Only a strip of the panel is drawn anew for each event of a run. */
  tellRun() {
    const { kind, view } = this.app.run;
    const c = this.liveCanvas.getContext('2d');
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.fillStyle = '#191818';
    c.clearRect(0, 0, ...LIVE);
    c.textAlign = 'left';
    const say = (s, y, size, color, weight = 400) => { c.font = `${weight} ${size}px ${SANS}`; c.fillStyle = color; c.fillText(s, 0, y, LIVE[0]); };
    const process = view && PROCESSES[view.event.process];
    say(process?.name ?? 'The Beams Collide', 30, 29, INK, 500);
    if (process) {
      c.fillStyle = INK;
      drawFormula(c, process.formula, 0, 68, 25);
      say(often(SEEN[kind], process.name), 98, 17, DIM);
      if (SEEN[kind].note) say(SEEN[kind].note, 121, 15, DIM);
    } else say('Most crossings leave nothing but background.', 64, 17, DIM);
    this.liveTex.needsUpdate = true;
  }

  /** To whoever has been watching. */
  drawAsk(c, text, button) {
    const y = this.wrap(c, text, this.app.kiosk.asking, 300, 48, { size: 38, weight: 500 });
    button('begin', this.app.kiosk.doubt ? 'Continue' : 'Start', L, y + 24, () => {}, { box: true, w: 104 });
    this.credit(text);
    this.finish();
  }

  /** The tour's words take the place of the controls. */
  drawTour(c, text, button, rule) {
    const { app } = this;
    const { tour } = app;
    const { stop, i } = tour;
    const wrap = (s, y, step, o) => this.wrap(c, text, s, y, step, o);
    text(`${i + 1} of ${TOTAL}`, L, 58, { size: 17, color: DIM });
    let y = wrap(stop.name, 108, 42, { size: 34, weight: 500 });
    y = wrap(stop.text, y + 10, 32, { size: 22 });
    y += 14;
    for (const [k, v] of app.tourFacts()) {
      text(k, L, y, { size: 19, color: DIM });
      text(v, L + 150, y, { size: 18, font: MONO });
      y += 32;
    }
    rule(FOOT - 46);
    button('back', '‹ Back', L, FOOT, () => tour.go(i - 1), { on: i > 0, box: true, w: 92 });
    button('play', tour.playing ? 'Pause' : 'Play', L + 102, FOOT, () => tour.play(), { w: 88, box: true });
    button('on', 'Next ›', L + 200, FOOT, () => tour.go(i + 1), { on: i < TOTAL - 1, w: 92, box: true });
    button('end', 'End tour', L + 302, FOOT, () => tour.end(), { box: true, w: 112 });
    this.credit(text);
    this.finish();
  }

  setFps(n) {
    const c = this.fpsCanvas.getContext('2d');
    c.clearRect(0, 0, 256, 48);
    c.font = `400 30px ${MONO}`;
    c.textAlign = 'right';
    c.fillStyle = DIM;
    c.fillText(n ? `${n} fps` : '', 250, 34);
    this.fpsTex.needsUpdate = true;
  }

  /** The bar shows that it can be taken hold of, and that it is. */
  setBar(near, held) {
    this.bar.material.opacity = held ? 1 : near ? 0.85 : REST;
    this.bar.scale.setScalar(near || held ? 1.12 : 1);
  }

  setHover(t, force = false) {
    if (t === this.hover && !force) return;
    this.hover = t;
    this.glow.visible = !!t;
    if (!t) return;
    const [x, y, w, h, r] = t.mark;
    this.glow.geometry.size(w * M, h * M, r * M);
    this.glow.position.set((x + w / 2 - W / 2) * M, (H / 2 - y - h / 2) * M, 0.0006);
  }

  /** How far it reaches from its middle, with the bar: left, right, down, up. m. */
  get extent() { return [(-W / 2) * M, (W / 2) * M, (-H / 2 - 38) * M, (H / 2) * M]; }

  /** What is under a point in the world: { target, far }, with the m from there to the panel, or null. */
  under(p) {
    if (!this.visible) return null;
    const { x, y, z } = this.worldToLocal(p);
    const [u, v] = [x / M + W / 2, H / 2 - y / M];
    if (u < 0 || u > W || v < 0 || v > H) return null;
    return { far: z * this.scale.x, target: this.at(u, v) };
  }

  at(x, y) { return this.targets.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null; }

  /** Distance to the panel along a world ray (or Infinity), and what it hits. */
  hit(origin, dir) {
    if (!this.visible) return null;
    this.inv.copy(this.matrixWorld).invert();
    const o = this.point.copy(origin).applyMatrix4(this.inv);
    const d = _d.copy(dir).transformDirection(this.inv);
    if (Math.abs(d.z) < 1e-6) return null;
    const t = -o.z / d.z;
    if (t <= 0) return null;
    const x = (o.x + d.x * t) / M + W / 2;
    const y = H / 2 - (o.y + d.y * t) / M;
    // Around the bar there is room for an unsteady hand.
    _hit.bar = Math.abs(x - W / 2) < 120 && y > H && y < H + 62;
    if (!_hit.bar && (x < 0 || x > W || y < 0 || y > H)) return null;
    _hit.distance = t * this.scale.x;
    _hit.target = this.at(x, y);
    return _hit;
  }
}

const _d = new Vector3();
const _hit = { distance: 0, target: null, bar: false };
