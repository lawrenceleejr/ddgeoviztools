// The in-headset panel: text only, one canvas texture that is redrawn when
// something changes and never otherwise. Hover moves a separate thin rule, so
// pointing around costs no texture upload.
import {
  CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Vector3, Matrix4,
  LinearMipmapLinearFilter, DoubleSide, Shape, ShapeGeometry,
} from 'three';
import { COLORS } from './event.js';
import { SPEAKER } from './music.js';
import { STOPS } from './tour.js';
import { drawFormula } from './quanta.js';

const TOTAL = STOPS.length;
const W = 560;
const H = 688;
const DPR = 2;
const M = 0.001; // metres per canvas unit
const INK = '#f5eee6';
const DIM = '#8f877f';
const SANS = 'Inter, sans-serif';
const MONO = '"IBM Plex Mono", monospace';

const REST = 0.4; // opacity of the bar when nobody points at it

function pill(w, h) {
  const r = h / 2;
  return new Shape().moveTo(-w / 2 + r, -r).lineTo(w / 2 - r, -r).absarc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2).lineTo(-w / 2 + r, r).absarc(-w / 2 + r, 0, r, Math.PI / 2, 1.5 * Math.PI);
}

export class Panel extends Group {
  constructor(app) {
    super();
    this.app = app;
    this.targets = [];
    this.hover = null;
    this.canvas = document.createElement('canvas');
    this.canvas.width = W * DPR;
    this.canvas.height = H * DPR;
    this.tex = new CanvasTexture(this.canvas);
    this.tex.colorSpace = 'srgb';
    this.tex.minFilter = LinearMipmapLinearFilter;
    this.tex.anisotropy = 4;
    this.face = new Mesh(new PlaneGeometry(W * M, H * M), new MeshBasicMaterial({ map: this.tex, side: DoubleSide }));
    this.rule = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: 0xffffff }));
    this.rule.visible = false;

    // Frame rate has its own tiny texture; it changes once a second.
    this.fpsCanvas = document.createElement('canvas');
    this.fpsCanvas.width = 256;
    this.fpsCanvas.height = 48;
    this.fpsTex = new CanvasTexture(this.fpsCanvas);
    this.fpsTex.colorSpace = 'srgb';
    this.fps = new Mesh(new PlaneGeometry(128 * M, 24 * M), new MeshBasicMaterial({ map: this.fpsTex }));
    this.fps.position.set((W / 2 - 96) * M, (-H / 2 + 28) * M, 0.0008);
    this.add(this.face, this.rule, this.fps);
    // The bar under it is a handle, as windows have in a headset.
    this.bar = new Mesh(new ShapeGeometry(pill(0.15, 0.011), 8), new MeshBasicMaterial({ color: 0xf5eee6, opacity: REST, side: DoubleSide }));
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

  draw() {
    const { app } = this;
    const c = this.canvas.getContext('2d');
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.fillStyle = '#101011';
    c.fillRect(0, 0, W, H);
    this.targets = [];
    const L = 32;
    const text = (s, x, y, { size = 20, color = INK, font = SANS, weight = 400, align = 'left' } = {}) => {
      c.font = `${weight} ${size}px ${font}`;
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = 'alphabetic';
      c.fillText(s, x, y);
      return c.measureText(s).width;
    };
    const button = (id, s, x, y, run, { on = true, w = 0, box = false } = {}) => {
      // An outlined button starts at x and has its words in the middle.
      c.font = `500 21px ${SANS}`;
      if (box) { const edge = x; x += (w - c.measureText(s).width) / 2; box = [edge, w]; }
      const tw = text(s, x, y, { color: on ? INK : DIM, size: 21, weight: 500 });
      if (box) {
        this.targets.push({ id, x: box[0], y: y - 32, w: box[1], h: 46, run, line: [x, y + 8, tw] });
        c.strokeStyle = on ? 'rgba(255,255,255,0.4)' : 'rgba(255,255,255,0.16)';
        c.lineWidth = 1;
        c.beginPath();
        c.roundRect(box[0] + 0.5, y - 30.5, box[1] - 1, 45, 8);
        c.stroke();
        return;
      }
      const width = w || tw;
      this.targets.push({ id, x: x - 10, y: y - 32, w: width + 20, h: 46, run, line: [x, y + 8, tw] });
    };
    const rule = (y) => { c.fillStyle = 'rgba(255,255,255,0.16)'; c.fillRect(L, y, W - 2 * L, 1); };

    if (app.tour?.on) { this.drawTour(c, text, button, rule); return; }
    if (app.inside.immerse.on) { this.drawInside(c, text, button, rule); return; }
    const ev = app.event;
    if (ev) {
      text(`Event ${app.eventIndex + 1} of ${app.events.length}`, L, 52, { size: 28, weight: 500 });
      text(app.eventName, W - L, 52, { size: 15, color: DIM, align: 'right' });
      let x = L;
      const stat = (n, unit, color) => {
        x += text(String(n), x, 88, { size: 19, font: MONO, color }) + 7;
        x += text(unit, x, 88, { size: 17, color: DIM }) + 22;
      };
      stat(ev.tracks, 'tracks', INK);
      stat(ev.hits.length, 'hits', COLORS.hit);
      stat(ev.energy.toFixed(0), 'GeV', COLORS.hit);
      text(ev.title.slice(0, 26), W - L, 88, { size: 17, align: 'right' });
      x = L;
      for (const [s, color] of [['positive', COLORS.positive], ['negative', COLORS.negative], ['neutral', COLORS.neutral]]) {
        x += text(s, x, 114, { size: 16, color }) + 16;
      }
      button('prev', '‹ Previous', L, 158, () => app.stepEvent(-1), { box: true, w: 136 });
      button('next', 'Next ›', L + 146, 158, () => app.stepEvent(1), { box: true, w: 100 });
      button('tour', 'Explore MAIA', L + 330, 158, () => app.tour.start());
    } else {
      text('No event loaded', L, 52, { size: 28, weight: 500, color: DIM });
    }
    rule(182);

    const row = (title, y, options) => {
      text(title, L, y, { size: 16, color: DIM });
      let x = 132;
      for (const [id, s, on, run] of options) {
        button(id, s, x, y, run, { on });
        c.font = `500 21px ${SANS}`;
        x += c.measureText(s).width + 28;
      }
    };
    row('Cutaway', 222, [0, 45, 90, 135, 180].map((d) => [`cut${d}`, `${d}°`, app.cut === d, () => app.setCut(d)]));
    row('Scale', 270, [
      // Over your own room there is only the model: at its real size it would run through the walls.
      ...(app.roomy ? [] : [['life', 'Life-size', app.scaleName === 'life', () => app.place('life')]]),
      ['table', 'Table-top 1:10', app.scaleName === 'table', () => app.place('table')],
      ['micro', 'Collision', false, () => app.inside.immerse.toggle(true)],
    ]);
    const { wanted, volume } = app.music ?? { volume: 0 };
    row('Music', 318, [
      ['music', '      ', true, () => app.music.toggle()],
      ...[25, 50, 75, 100].map((v) => [`vol${v}`, `${v}%`, Math.round(volume * 100) === v, () => app.music.set({ volume: v / 100 })]),
    ]);
    c.save();
    c.translate(130, 296);
    c.scale(1.25, 1.25);
    c.strokeStyle = INK;
    c.lineWidth = 1.5;
    c.lineCap = c.lineJoin = 'round';
    for (const d of [SPEAKER[0], SPEAKER[wanted ? 1 : 2]]) c.stroke(new Path2D(d));
    c.restore();
    rule(342);

    const items = [
      ...app.groups.map((g, i) => [`g${i}`, g.label, app.shown[i], () => app.toggleGroup(i), `rgb(${g.rgb})`]),
      ['lattice', 'Accelerator', app.showLattice, () => app.toggleLattice(), 'rgb(116, 128, 146)'],
      ['event', 'Event', app.showEvent, () => app.toggleEvent(), COLORS.hit],
      ['labels', 'Detector labels', app.showLabels, () => app.toggleLabels(), INK],
    ];
    const rows = Math.ceil(items.length / 2);
    items.forEach(([id, s, on, run, color], i) => {
      const x = L + Math.floor(i / rows) * 252;
      const y = 382 + (i % rows) * 42;
      c.fillStyle = color;
      c.globalAlpha = on ? 1 : 0.25;
      c.fillRect(x, y - 14, 14, 14);
      c.globalAlpha = 1;
      button(id, s, x + 26, y, run, { on, w: 190 });
    });

    if (app.logo) c.drawImage(app.logo, W - L - 44, 552, 44, 54);

    rule(618);
    button('home', 'Recentre', L, H - 26, () => { app.spots = {}; app.place(app.scaleName); });
    button('hide', 'Hide', L + 136, H - 26, () => app.togglePanel(false));
    button('exit', 'Exit', L + 222, H - 26, () => app.exit());
    text('arXiv:2502.00181 · Lawrence Lee (UTK)', W - L, H - 8, { size: 10, color: DIM, align: 'right' });
    this.finish();
  }

  finish() {
    this.tex.needsUpdate = true;
    this.setHover(this.targets.find((t) => t.id === this.hover?.id) ?? null, true);
  }

  /** Words over as many lines as they need. Returns where the next line would be. */
  wrap(c, text, s, y, step, o) {
    const L = 32;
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
    const L = 32;
    text(`Event ${app.eventIndex + 1} of ${app.events.length}`, L, 52, { size: 17, color: DIM });
    let y = this.wrap(c, text, name, 104, 42, { size: 34, weight: 500 });
    c.fillStyle = INK;
    c.textAlign = 'left';
    drawFormula(c, formula, L, y + 14, 30);
    y += 76;
    if (this.told) y = this.wrap(c, text, words, y, 32, { size: 22 }) + 10;
    button('more', this.told ? 'Less' : 'More info', L, y, () => { this.told = !this.told; this.draw(); }, { on: false });
    rule(H - 164);
    button('prev', '‹ Previous', L, H - 114, () => app.stepEvent(-1), { box: true, w: 136 });
    button('next', 'Next ›', L + 146, H - 114, () => app.stepEvent(1), { box: true, w: 100 });
    button('back', 'Back to the detector', L + 276, H - 114, () => app.inside.immerse.toggle(false));
    rule(H - 70);
    button('home', 'Recentre', L, H - 26, () => { app.spots = {}; app.place(app.scaleName); });
    button('hide', 'Hide', L + 136, H - 26, () => app.togglePanel(false));
    button('exit', 'Exit', L + 222, H - 26, () => app.exit());
    text('arXiv:2502.00181 · Lawrence Lee (UTK)', W - L, H - 8, { size: 10, color: DIM, align: 'right' });
    this.finish();
  }

  /** The tour's words take the place of the controls. */
  drawTour(c, text, button, rule) {
    const { app } = this;
    const { tour } = app;
    const { stop, i } = tour;
    const L = 32;
    const wrap = (s, y, step, o) => this.wrap(c, text, s, y, step, o);
    text(`${i + 1} of ${TOTAL}`, L, 56, { size: 17, color: DIM });
    let y = wrap(stop.name, 104, 42, { size: 34, weight: 500 });
    y = wrap(stop.text, y + 10, 32, { size: 22 });
    y += 14;
    for (const [k, v] of app.tourFacts()) {
      text(k, L, y, { size: 19, color: DIM });
      text(v, L + 150, y, { size: 18, font: MONO });
      y += 32;
    }
    rule(H - 100);
    button('back', '‹ Back', L, H - 50, () => tour.go(i - 1), { on: i > 0, box: true, w: 90 });
    button('play', tour.playing ? 'Pause' : 'Play', L + 100, H - 50, () => tour.play(), { w: 90, box: true });
    button('on', 'Next ›', L + 200, H - 50, () => tour.go(i + 1), { on: i < TOTAL - 1, w: 90, box: true });
    button('end', 'End tour', L + 316, H - 50, () => tour.end());
    text('arXiv:2502.00181 · Lawrence Lee (UTK)', W - L, H - 8, { size: 10, color: DIM, align: 'right' });
    this.finish();
  }

  setFps(n) {
    const c = this.fpsCanvas.getContext('2d');
    c.fillStyle = '#101011';
    c.fillRect(0, 0, 256, 48);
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
    this.rule.visible = !!t;
    if (!t) return;
    const [x, y, w] = t.line;
    this.rule.scale.set(w * M, 2 * M, 1);
    this.rule.position.set((x + w / 2 - W / 2) * M, (H / 2 - y) * M, 0.0008);
  }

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
    _hit.target = this.targets.find((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) ?? null;
    return _hit;
  }
}

const _d = new Vector3();
const _hit = { distance: 0, target: null, bar: false };
