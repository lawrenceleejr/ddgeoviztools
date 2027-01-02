// How many events of each kind a physics run has had, on a logarithmic scale: from the
// Z boson to the WIMPs there are more than three powers of ten. In the options of the
// page, and in a headset as a thing of its own that floats beside the detector.
//
// Bars, a number on each, and the powers of ten as gaps in the bars. Nothing behind them.
import {
  BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, DynamicDrawUsage, Group, LinearMipmapLinearFilter, Matrix4, Mesh,
  MeshBasicMaterial, PlaneGeometry, ShaderMaterial, ShapeGeometry, Vector3,
} from 'three';
import { drawFormula, formula } from './quanta.js';
import { pill } from './panel.js';

const LOWEST = -0.35; // where the bars stand, as a power of ten: one event is to be seen
const FEWEST = 2; // powers of ten that are always there
const INK = '#f5eee6';
const DIM = '#b5aca3';
const MONO = '"IBM Plex Mono", monospace';

export const short = (n) => (n < 1e4 ? String(n) : n < 1e6 ? `${Math.floor(n / 1e3)}k` : `${(Math.floor(n / 1e5) / 10).toFixed(1)}M`);
const ticks = ['1', '10', '100', '1000', '10k', '100k', '1.0M', '10M', '100M'];

/** A curly bracket that lies on its side and points down, `w` wide and `h` high, as an outline:
 *  thin at the ends and the tip and `t` thick between, as if made with a pen. */
export function brace(w, h, t) {
  const [c, m, r] = [w / 2, h * 0.46, h * 1.25];
  const [low, up] = [m + t / 2, m - t / 2];
  return `M0 0C${0.04 * r} ${0.75 * low} ${0.35 * r} ${low} ${r} ${low}H${c - r}C${c - 0.4 * r} ${low} ${c - 0.08 * r} ${m + 0.35 * (h - m)} ${c} ${h}`
    + `C${c + 0.08 * r} ${m + 0.35 * (h - m)} ${c + 0.4 * r} ${low} ${c + r} ${low}H${w - r}C${w - 0.35 * r} ${low} ${w - 0.04 * r} ${0.75 * low} ${w} 0`
    + `C${w - 0.12 * r} ${0.6 * up} ${w - 0.45 * r} ${up} ${w - r} ${up}H${c + r}C${c + 0.3 * r} ${up} ${c + 0.06 * r} ${m} ${c} ${m + 0.4 * (h - m)}`
    + `C${c - 0.06 * r} ${m} ${c - 0.3 * r} ${up} ${c - r} ${up}H${r}C${0.45 * r} ${up} ${0.12 * r} ${0.6 * up} 0 0Z`;
}

/** The highest value that has to fit, as a power of ten. It moves softly. */
class Scale {
  top = FEWEST + 0.3;

  step(counts, dt) {
    const want = Math.max(FEWEST, Math.log10(Math.max(1, ...counts))) + 0.3;
    this.top += (want - this.top) * Math.min(1, dt * 1.5);
    return this;
  }

  /** 0 to 1 */
  at(power) { return Math.max(0, (power - LOWEST) / (this.top - LOWEST)); }
  of(count) { return count > 0 ? this.at(Math.log10(count)) : 0; }
}

/** On the page. Each bar is a button that shows one such event. */
export class Columns {
  axis = new Scale();

  constructor(root, kinds, show) {
    const make = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
    this.lines = ticks.map((words, i) => ({ power: i, e: make('span', { className: 'tick', textContent: words }) }));
    this.bars = kinds.map(({ name, symbol }, i) => {
      const [bar, number] = [make('i', {}), make('b', {})];
      const e = make('button', { title: `${name}${kinds[i].hypothetical ? ' (Hypothetical)' : ''}: show one`, ariaLabel: `${name}: 0. Show one`, onclick: () => show(i) }, make('span', { className: 'plot' }, bar, number), make('span', { className: 'name', innerHTML: formula(symbol) }));
      return { e, bar, number, name };
    });
    this.root = root;
    root.append(make('div', { className: 'lines' }, ...this.lines.map((l) => l.e)), ...this.bars.map((b) => b.e), make('span', { className: 'maybe', innerHTML: `<svg viewBox="0 0 60 8" aria-hidden="true"><path d="${brace(60, 8, 1.3)}" /></svg>Hypothetical`, style: `width:calc((100% - 34px) * ${kinds.filter((k) => k.hypothetical).length / kinds.length})` }));
  }

  update(counts, now, dt) {
    const scale = this.axis.step(counts, dt);
    const tall = this.bars[0].e.firstChild.clientHeight;
    const is = [now, tall, scale.top.toFixed(3), ...counts].join();
    if (is === this.was || !tall) return;
    this.was = is;
    for (const { e, power } of this.lines) {
      const at = scale.at(power);
      e.hidden = at > 1;
      e.style.transform = `translateY(${(-at * tall).toFixed(1)}px)`;
    }
    const per = tall / (scale.top - LOWEST);
    this.root.style.setProperty('--decade', `${per.toFixed(2)}px`);
    this.root.style.setProperty('--first', `${(-LOWEST * per).toFixed(2)}px`);
    this.bars.forEach(({ e, bar, number, name }, i) => {
      const high = scale.of(counts[i]) * tall;
      bar.style.height = `${high.toFixed(1)}px`;
      number.style.transform = `translateY(${(-high).toFixed(1)}px)`;
      const words = counts[i] ? short(counts[i]) : '';
      if (number.textContent !== words) number.textContent = words;
      const said = `${name}: ${counts[i]}. Show one`;
      if (e.ariaLabel !== said) e.ariaLabel = said;
      e.classList.toggle('now', i === now);
    });
  }
}

// ── in a headset ───────────────────────────────────────────────────────────

const M = 0.0017; // metres per unit: a little over a metre wide
const [W, H] = [640, 442];
const [X0, Y0, TALL] = [66, 72, 290]; // where the bars begin, from the lower left corner, and how high they can be
const GLYPHS = '0123456789.,kM crossings';

/** Letters of one width from one texture. Changing them uploads a few numbers and no picture. */
class Type extends Mesh {
  constructor(most) {
    const [w, h] = [36, 64];
    const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: h });
    const c = canvas.getContext('2d');
    c.font = `400 48px ${MONO}`;
    c.textAlign = 'center';
    c.fillStyle = '#fff';
    c.shadowColor = 'rgba(0, 0, 0, 0.8)';
    c.shadowBlur = 6;
    const at = new Map([...new Set(GLYPHS)].map((g, i) => { c.fillText(g, (i + 0.5) * w, 48); return [g, i]; }));
    const map = new CanvasTexture(canvas);
    map.colorSpace = 'srgb';
    map.minFilter = LinearMipmapLinearFilter;
    map.anisotropy = 4;
    const g = new BufferGeometry();
    for (const [name, n] of [['position', 3], ['uv', 2], ['color', 4]]) g.setAttribute(name, new BufferAttribute(new Float32Array(most * 4 * n), n).setUsage(DynamicDrawUsage));
    g.setIndex(Array.from({ length: most }, (_, i) => [0, 1, 2, 2, 1, 3].map((k) => i * 4 + k)).flat());
    super(g, new MeshBasicMaterial({ map, transparent: true, vertexColors: true, side: DoubleSide, forceSinglePass: true, depthWrite: false }));
    Object.assign(this, { at, w, most, n: 0 });
  }

  /** `align`: 0 left, 0.5 middle, 1 right. */
  put(words, x, y, size, align = 0, [r, g, b] = [1, 1, 1], alpha = 1) {
    const step = size * 0.6;
    const { position, uv, color } = this.geometry.attributes;
    x -= words.length * step * align;
    for (const letter of words) {
      const i = this.at.get(letter);
      if (letter !== ' ' && i !== undefined && this.n < this.most) {
        for (let k = 0; k < 4; k++) {
          const [a, b_] = [k & 1, k >> 1];
          const j = this.n * 4 + k;
          position.setXYZ(j, (x + step / 2 + (a - 0.5) * size * 0.75) * M, (y + (b_ * 64 - 16) * (size / 48)) * M, 0);
          uv.setXY(j, ((i + a) * this.w) / 1024, b_);
          color.setXYZW(j, r, g, b, alpha);
        }
        this.n++;
      }
      x += step;
    }
  }

  begin() { this.n = 0; }

  end() {
    this.geometry.setDrawRange(0, this.n * 6);
    for (const a of Object.values(this.geometry.attributes)) a.needsUpdate = true;
  }
}

const GOLD = [0.86, 0.66, 0.40];

export class Chart extends Group {
  axis = new Scale();

  constructor(kinds) {
    super();
    this.wide = (W - X0) / kinds.length;
    this.lit = kinds.map(() => 0);
    // What never changes: the names, the line they stand on, and what this is.
    const canvas = Object.assign(document.createElement('canvas'), { width: W * 2, height: H * 2 });
    const c = canvas.getContext('2d');
    c.scale(2, 2);
    c.shadowColor = 'rgba(0, 0, 0, 0.8)';
    c.shadowBlur = 6;
    c.fillStyle = INK;
    c.font = '500 22px Inter, sans-serif';
    c.fillText('Events of Each Kind', X0 + 4, 30);
    kinds.forEach(({ symbol }, i) => {
      const x = X0 + (i + 0.5) * this.wide;
      const probe = document.createElement('canvas').getContext('2d');
      c.fillStyle = INK;
      drawFormula(c, symbol, x - (drawFormula(probe, symbol, 0, 0, 22) - 3) / 2, H - Y0 + 31, 22);
    });
    // What nobody has seen yet says so.
    const maybe = kinds.findIndex((k) => k.hypothetical);
    c.fillStyle = DIM;
    c.font = '400 14px Inter, sans-serif';
    c.textAlign = 'center';
    c.fillText('Hypothetical', X0 + ((maybe + kinds.length) / 2) * this.wide, H - Y0 + 65);
    const across = (kinds.length - maybe) * this.wide - 22;
    c.save();
    c.translate(W - 11 - across, H - Y0 + 38);
    c.fill(new Path2D(brace(across, 12, 2)));
    c.restore();
    c.fillRect(X0, H - Y0, W - X0, 1);
    const map = new CanvasTexture(canvas);
    map.colorSpace = 'srgb';
    map.minFilter = LinearMipmapLinearFilter;
    map.anisotropy = 4;
    this.face = new Mesh(new PlaneGeometry(W * M, H * M), new MeshBasicMaterial({ map, transparent: true, side: DoubleSide, forceSinglePass: true, depthWrite: false }));
    // The bars.
    const g = new BufferGeometry();
    const n = kinds.length;
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 12), 3).setUsage(DynamicDrawUsage));
    g.setAttribute('aBar', new BufferAttribute(new Float32Array(n * 12), 3).setUsage(DynamicDrawUsage)); // power of ten, share of the height, how bright
    g.setIndex(Array.from({ length: n }, (_, i) => [0, 1, 2, 2, 1, 3].map((k) => i * 4 + k)).flat());
    this.bars = new Mesh(g, new ShaderMaterial({
      transparent: true, side: DoubleSide, forceSinglePass: true, depthWrite: false,
      vertexShader: 'attribute vec3 aBar; varying vec3 vBar; void main() { vBar = aBar; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vBar;
void main() {
  // A gap at each power of ten.
  float away = abs(vBar.x - floor(vBar.x + 0.5));
  float gap = vBar.x < -0.2 ? 1.0 : smoothstep(0.35, 1.15, away / max(fwidth(vBar.x), 0.004));
  vec3 c = mix(vec3(${GOLD.join(', ')}), vec3(1.0, 0.90, 0.72), vBar.z);
  gl_FragColor = vec4(c, gap * mix(0.55 + 0.35 * vBar.y, 1.0, vBar.z));
  #include <colorspace_fragment>
}`,
    }));
    this.type = new Type(110);
    this.bar = new Mesh(new ShapeGeometry(pill(0.22, 0.016), 8), new MeshBasicMaterial({ color: 0xf5eee6, opacity: 0.4, side: DoubleSide, forceSinglePass: true, transparent: true }));
    this.bar.position.set((X0 / 2) * M, (-H / 2 - 18) * M, 0);
    this.type.position.set((-W / 2) * M, (-H / 2) * M, 0.0006);
    this.bars.position.copy(this.type.position).setZ(0.0003);
    this.add(this.face, this.bars, this.type, this.bar);
    for (const m of this.children) { m.frustumCulled = false; m.renderOrder = m === this.type ? 3.1 : 3; }
    this.visible = false;
    this.inv = new Matrix4();
    this.found = { distance: 0, target: null, bar: true };
  }

  update(counts, now, dt, crossings) {
    if (!this.visible) return;
    const scale = this.axis.step(counts, dt);
    const { position, aBar } = this.bars.geometry.attributes;
    const { type, wide, lit } = this;
    type.begin();
    for (let p = 0; p < ticks.length && scale.at(p) <= 1; p++) type.put(ticks[p], X0 - 8, Y0 + scale.at(p) * TALL - 5, 15, 1, [0.62, 0.58, 0.54]);
    counts.forEach((count, i) => {
      lit[i] += ((i === now ? 1 : 0) - lit[i]) * Math.min(1, dt * 5);
      const high = scale.of(count) * TALL;
      const x = X0 + (i + 0.5) * wide;
      const power = count ? Math.log10(count) : LOWEST;
      for (let k = 0; k < 4; k++) {
        const up = k >> 1;
        position.setXYZ(i * 4 + k, (x + ((k & 1) - 0.5) * wide * 0.7) * M, (Y0 + up * high) * M, 0);
        aBar.setXYZ(i * 4 + k, up ? power : LOWEST, up ? high / TALL : 0, lit[i]);
      }
      if (count) type.put(short(count), x, Y0 + high + 7, 18, 0.5, i === now ? [1, 0.95, 0.86] : [0.80, 0.74, 0.66]);
    });
    type.put(`${(Math.floor(crossings / 1000) * 1000).toLocaleString('en-US')} crossings`, W - 4, H - 30, 17, 1, [0.62, 0.58, 0.54]);
    type.end();
    position.needsUpdate = aBar.needsUpdate = true;
  }

  setBar(near, held) {
    this.bar.material.opacity = held ? 1 : near ? 0.85 : 0.4;
    this.bar.scale.setScalar(near || held ? 1.12 : 1);
  }

  /** How far it reaches from its middle, with the bar: left, right, down, up. m. */
  get extent() { return [(-W / 2) * M, (W / 2) * M, (-H / 2 - 28) * M, (H / 2) * M]; }

  /** Only the bar under it can be taken hold of; the rest is air. */
  hit(origin, dir) {
    if (!this.visible) return null;
    this.inv.copy(this.matrixWorld).invert();
    const o = _o.copy(origin).applyMatrix4(this.inv);
    const d = _d.copy(dir).transformDirection(this.inv);
    if (Math.abs(d.z) < 1e-6) return null;
    const t = -o.z / d.z;
    if (t <= 0 || Math.abs(o.x + d.x * t - this.bar.position.x) > 0.17 || Math.abs(o.y + d.y * t - this.bar.position.y) > 0.042) return null;
    this.found.distance = t * this.scale.x;
    return this.found;
  }
}
const _o = new Vector3();
const _d = new Vector3();
