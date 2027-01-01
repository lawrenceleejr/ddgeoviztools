// The ride: for children, and for anyone who has never held a game controller (vr/?kiosk=ride).
// Put the headset on, and after a moment in the dark it starts: along the magnets of the
// accelerator, up to the detector and into it, a collision, the same far smaller than an atom,
// and goodbye. A voice tells all of it, and the words can be read, too. Nothing has to be
// pressed, and nothing that is pressed does anything.
//
// People are moved here, which the rest of the app never does. So that it agrees with them, they
// stand on a platform with a rail, which keeps still around them; it goes slowly, straight
// ahead, and never turns. Wherever the view has to turn, it goes dark for a moment instead,
// and comes back in the direction they are looking.
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, Group, LinearFilter, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial, TorusGeometry } from 'three';
import { light } from './light.js';
import LINES from './ride.json';

const DARK = 1.5; // s before it starts
const FADE = 0.8; // s to go dark, and again to see
const LATE = 0.5; // s until a line is heard, while the music makes room
const LOW = -1.2; // m, the floor of the hall, so that the magnets run at the height of the chest
const STEP = 0.12; // m, the platform above it
const ACROSS = 0.15; // m, the platform above the cut through the detector
const CUT = 90; // degrees
const OPENING = 2.6; // s

const SILICON = ['beampipe', 'vertex', 'inner', 'outer'];
const all = null;

// Where one stands, m, and looks; then line by line: `rest` s of quiet after it, `to` where the
// platform gets to by the end of `over` lines, `lit` the parts it is about, `event` the collision at
// its last word.
const SCENES = [
  {
    at: [2.0, LOW + STEP, 33], look: [2.0, 0, 0], lamp: 1, beam: 40, cut: 0,
    lines: [['hello', { rest: 1.2 }], ['tunnel', { rest: 0.8, to: [2.0, LOW + STEP, 13.5], over: 3 }], ['fast', { rest: 0.8 }], ['ahead', { rest: 1.6 }]],
  },
  {
    at: [9.6, LOW + STEP, 6.2], look: [0, 0, 0], cut: 0,
    lines: [
      ['big', { rest: 1 }], ['open', { rest: OPENING + 0.6, opens: true }], ['onion', { rest: 0.5 }],
      ['tracker', { rest: 0.8, lit: SILICON }], ['magnet', { rest: 0.8, lit: ['solenoid'] }], ['catch', { rest: 0.8, lit: ['ecal', 'hcal'] }], ['muons', { rest: 0.9, lit: ['yoke'] }],
      ['float', { rest: 7.5, lit: all, to: [3.3, ACROSS, 2.13], over: 1 }],
      ['watch', { rest: 0.5 }], ['count', { rest: 3.2, event: 0 }], ['crash', { rest: 1 }], ['another', { rest: 5, event: 4 }],
    ],
  },
  {
    at: [0, 0, 0], look: [0, 0, -1], inside: 2, // a Higgs boson to two photons
    // The clock of the diagram: [line, s into it, where the diagram is then]
    clock: [['shrink', 0, 0], ['higgs', 0, 0.6], ['higgs', LATE + 2.6, 1.95], ['light', 0, 2.55], ['light', 2.4, 4.1], ['light', 6, 6]],
    lines: [['shrink', { rest: 0.4 }], ['higgs', { rest: 0.4 }], ['light', { rest: 2 }]],
  },
  {
    at: [4.7, ACROSS, 3.0], look: [0, 0, 0], run: true, cut: CUT,
    lines: [['many', { rest: 1.2 }], ['search', { rest: 1 }], ['plan', { rest: 1.2 }], ['bye', { rest: 2 }]],
  },
];

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };
/** From 0 to 1 in `time` at an even pace, but for the start and the stop. */
const travel = (t, time, soft = 2.5) => {
  const s = Math.min(soft, time / 2);
  const x = Math.min(time, Math.max(0, t));
  const far = (u) => (u < s ? (u * u) / (2 * s) : u - s / 2);
  return (x < time - s ? far(x) : time - s - far(time - x)) / (time - s);
};

/** When everything happens, s from the start. */
export const PLAN = (() => {
  let t = DARK;
  const words = Object.fromEntries(LINES.map((l) => [l.id, l]));
  return SCENES.map((scene) => {
    const from = t;
    const lines = scene.lines.map(([id, o], i) => {
      const { text, seconds } = words[id];
      const line = { id, text, ...o, t, spoken: t + LATE + seconds, first: i === 0 };
      t = line.spoken + o.rest;
      return line;
    });
    lines.forEach((l, i) => { if (l.to) l.there = lines[i + l.over - 1].spoken + lines[i + l.over - 1].rest * (l.over > 1 ? 1 : 0.9); });
    t += FADE;
    const at = (id) => lines.find((l) => l.id === id).t;
    return { ...scene, lines, from, until: t, clock: scene.clock?.map(([id, s, q]) => [at(id) + s, q]) };
  });
})();
export const TAKES = PLAN.at(-1).until; // s

export class Ride {
  on = false;
  over = false; // and dark
  t = 0;
  beam = 0; // m of beam to be seen on each side

  takes = TAKES;

  constructor(app, base) {
    this.app = app;
    this.car = new Car();
    this.car.visible = false;
    app.rig.add(this.car);
    app.renderer.compile(this.car, app.camera, app.scene); // nothing may hitch later
    this.voice = Object.fromEntries(LINES.map(({ id }) => [id, fetch(`${base}vr/voice/ride-${id}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)]));
  }

  start() {
    const { app } = this;
    this.end();
    this.on = true;
    this.over = false;
    this.t = 0;
    this.scene = this.line = null;
    this.lit = app.groups.map(() => 1);
    app.input.reset();
    app.showLabels = app.showEvent = false;
    app.showCurrent();
    app.togglePanel(false);
    app.studio.floor.position.y = LOW;
    this.veil(1);
  }

  /** Everything as the rest of the app expects it. */
  end() {
    const { app } = this;
    if (!this.on) return;
    this.on = false;
    this.leave();
    app.music.hold();
    this.car.visible = false;
    this.shine(() => 1, 1);
    app.studio.floor.position.y = 0;
    this.veil(0);
  }

  veil(a) {
    const { veil } = this.app.inside.immerse;
    veil.position.copy(this.app.head);
    veil.material.opacity = a;
    veil.visible = a > 0;
  }

  step(dt) {
    if (!this.on || this.over) { if (this.on) this.veil(1); return; }
    const t = (this.t += dt);
    const scene = PLAN.find((s) => t >= s.from && t < s.until);
    if (!scene) {
      if (t >= TAKES) { this.leave(); this.over = true; this.car.visible = false; }
      this.veil(1);
      return;
    }
    if (scene !== this.scene) { this.leave(); this.enter(scene); }
    this.move();
    const line = scene.lines.findLast((l) => t >= l.t);
    if (line !== this.line) this.say(line);
    this.car.tell(line.text, (t - line.t - LATE) / (line.spoken - line.t - LATE), scene.until - FADE - t);
    if (this.due && t >= this.due) this.opening();
    // The parts that a line is about are bright, and the others are not.
    const { lit } = scene.lines.findLast((l) => t >= l.t && l.lit !== undefined) ?? {};
    this.shine((id) => (!lit ? 1 : lit.includes(id) ? 1.6 : 0.16), 1 - Math.exp(-dt * 4));
    if (scene.clock) this.pace(scene.clock, dt);
    this.veil(Math.max(1 - smooth((t - scene.from) / FADE), smooth((t - scene.until + FADE) / FADE)));
  }

  enter(scene) {
    const { app } = this;
    this.scene = scene;
    this.line = null;
    const [x, y, z] = scene.at;
    app.standAt({ stand: [x, 0, z], look: scene.look });
    app.rig.position.y = y;
    app.rig.updateMatrixWorld();
    this.base = app.rig.position.clone();
    this.car.settle(app.head, app.headYaw(), scene.inside !== undefined);
    this.beam = scene.beam ?? 0;
    light.uLamp.value = scene.lamp ?? 0;
    if (scene.cut !== undefined) app.cutTo(scene.cut);
    if (scene.run) { app.run.start(); app.togglePanel(false); app.run.chart.visible = false; }
    if (scene.inside !== undefined) {
      app.eventIndex = scene.inside;
      app.showEvent = true;
      app.inside.immerse.cross(true);
      app.inside.quanta.matrix.elements[13] += 0.16; // there are words under it
      app.inside.immerse.aim();
    }
  }

  leave() {
    const { app } = this;
    app.inside.immerse.leave();
    app.inside.quanta.rate = 1;
    app.run.end();
    app.showEvent = false;
    app.showCurrent();
    light.uLamp.value = this.beam = 0;
    this.due = 0;
  }

  say(line) {
    const { app } = this;
    this.line = line;
    this.voice[line.id].then((data) => { if (data && this.on && this.line === line) app.music.say(data); });
    if (line.opens) this.due = line.spoken;
    if (line.event !== undefined) {
      app.eventIndex = line.event;
      app.showEvent = true;
      app.showCurrent(line.spoken - this.t);
    }
  }

  /** The detector is cut open. */
  opening() {
    const k = this.app.calm.matches ? 1 : (this.t - this.due) / OPENING;
    this.app.cutTo(CUT * smooth(k));
    if (k >= 1) this.due = 0;
  }

  /** Where the platform is now. It is up before it is over the edge of the detector. */
  move() {
    const { app, scene, t, base } = this;
    const leg = scene.lines.find((l) => l.to);
    if (!leg) return;
    const k = app.calm.matches ? (t >= leg.t ? 1 : 0) : travel(t - leg.t, leg.there - leg.t);
    const [x, y, z] = leg.to.map((v, i) => v - scene.at[i]);
    app.rig.position.set(base.x + x * k, base.y + y * smooth(k / 0.38), base.z + z * k);
    app.rig.updateMatrixWorld();
  }

  shine(want, k) {
    const { detector, groups, shown } = this.app;
    groups.forEach(({ id }, i) => {
      const to = want(id);
      this.lit[i] += (to - this.lit[i]) * k;
      if (Math.abs(to - this.lit[i]) < 0.004) this.lit[i] = to;
      detector.setPart(i, 0, shown[i] ? this.lit[i] : 0);
    });
  }

  /** The diagram keeps time with the words. */
  pace(clock, dt) {
    const { quanta } = this.app.inside;
    const i = clock.findLastIndex(([t]) => this.t >= t);
    if (i < 0 || i === clock.length - 1 || !dt) { quanta.rate = i < 0 ? 0 : 1; return; }
    const [[t0, q0], [t1, q1]] = [clock[i], clock[i + 1]];
    quanta.rate = Math.max(0, q0 + ((q1 - q0) * (this.t - t0)) / (t1 - t0) - quanta.t) / dt;
  }
}

const METAL = new ShaderMaterial({
  uniforms: { uRail: { value: 1 } },
  vertexShader: /* glsl */ `
attribute vec3 aColor;
attribute float aUp; // how far up it goes with the rail
uniform float uRail;
varying vec3 vN, vV, vColor;
void main() {
  vec4 p = modelViewMatrix * vec4(position + vec3(0.0, aUp * uRail, 0.0), 1.0);
  vN = normalMatrix * normal;
  vV = -p.xyz;
  vColor = aColor;
  gl_Position = projectionMatrix * p;
}`,
  fragmentShader: /* glsl */ `
varying vec3 vN, vV, vColor;
void main() {
  vec3 n = normalize(vN), v = normalize(vV);
  vec3 up = normalize((viewMatrix * vec4(0.35, 0.85, 0.4, 0.0)).xyz);
  float shine = pow(max(dot(n, normalize(up + v)), 0.0), 40.0);
  gl_FragColor = vec4(vColor * (0.16 + 0.55 * max(dot(n, up), 0.0) + 1.1 * shine), 1.0);
  #include <colorspace_fragment>
}`,
});

const ROUND = 0.85; // m, the radius of the platform
const BELOW = 0.62; // m, the rail below the eyes
const W = 1024;
const H = 168;
const SIZE = 46; // px, of the type
const FAR = 2.1; // m, the words from the eyes
const WIDE = 1.7; // m

/** The platform, the rail around it, and the words, which stand still in front of whoever rides. */
class Car extends Group {
  constructor() {
    super();
    const brass = new Color('#c79a55');
    const dark = new Color('#2c2a29');
    const [pos, nor, col, up, index] = [[], [], [], [], []];
    const add = (g, color, lift) => {
      const from = pos.length / 3;
      const [p, n] = [g.attributes.position, g.attributes.normal];
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        col.push(color.r, color.g, color.b);
        up.push(lift(p.getY(i)));
      }
      index.push(...[...g.index.array].map((i) => i + from));
    };
    const ring = (r, tube) => new TorusGeometry(r, tube, 8, 64).rotateX(Math.PI / 2);
    add(new CylinderGeometry(ROUND, ROUND, 0.05, 64).translate(0, -0.03, 0), dark, () => 0);
    add(ring(ROUND, 0.014), brass, () => 0);
    add(ring(ROUND - 0.03, 0.016), brass, () => 1);
    for (let i = 0; i < 6; i++) {
      const a = ((i + 0.5) / 6) * 2 * Math.PI;
      add(new CylinderGeometry(0.009, 0.009, 0.002, 8).translate((ROUND - 0.03) * Math.cos(a), 0, (ROUND - 0.03) * Math.sin(a)), brass, (y) => (y > 0 ? 1 : 0));
    }
    const g = new BufferGeometry();
    for (const [name, data, n] of [['position', pos, 3], ['normal', nor, 3], ['aColor', col, 3], ['aUp', up, 1]]) g.setAttribute(name, new BufferAttribute(new Float32Array(data), n));
    g.setIndex(index);
    this.body = new Mesh(g, METAL);
    this.body.frustumCulled = false;

    this.canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    this.map = new CanvasTexture(this.canvas);
    this.map.minFilter = LinearFilter;
    this.map.generateMipmaps = false;
    this.words = new Mesh(new PlaneGeometry(WIDE, (WIDE * H) / W), new MeshBasicMaterial({ map: this.map, transparent: true, depthTest: false, depthWrite: false }));
    this.words.renderOrder = 5;
    this.add(this.body, this.words);
    this.parts = new Map(); // a line in pieces that fit
  }

  /** Under the head, and turned the way it looks. The words are above what there is to see, or `below`. */
  settle(head, yaw, below) {
    this.visible = true;
    this.position.set(head.x, 0, head.z);
    this.rotation.y = yaw;
    METAL.uniforms.uRail.value = Math.max(0.3, head.y - BELOW);
    const a = below ? -0.5 : 0.33;
    this.words.position.set(0, head.y + FAR * Math.sin(a), -FAR * Math.cos(a));
    this.words.rotation.x = a;
    this.updateMatrixWorld(true);
  }

  /** The sentence that is being said, `k` of the way through the line. They go `left` s before the end. */
  tell(text, k, left) {
    if (!this.parts.has(text)) {
      const all = text.match(/[^.!?]+[.!?]+/g).map((s) => s.trim());
      // Short ones share a place: nobody can read a word and look at the same time.
      const parts = [];
      for (const s of all) if (parts.length && `${parts.at(-1)} ${s}`.length < 62) parts[parts.length - 1] += ` ${s}`; else parts.push(s);
      let n = 0;
      this.parts.set(text, parts.map((s) => { const from = n / text.length; n += s.length + 1; return [from, s]; }));
    }
    const [, now] = this.parts.get(text).findLast(([from]) => from <= Math.max(0, k));
    if (now !== this.told) { this.told = now; this.write(now); }
    this.words.material.opacity = clamp(left / 0.4);
  }

  write(s) {
    const c = this.canvas.getContext('2d');
    c.clearRect(0, 0, W, H);
    c.font = `500 ${SIZE}px Inter, sans-serif`;
    c.textAlign = 'center';
    c.fillStyle = '#f5eee6';
    c.shadowColor = 'rgba(0, 0, 0, 0.9)';
    c.shadowBlur = 14;
    // Two rows of about the same length.
    const words = s.split(' ');
    let rows = [s];
    if (c.measureText(s).width > W - 40) {
      let best = Infinity;
      for (let i = 1; i < words.length; i++) {
        const two = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
        const w = Math.max(...two.map((r) => c.measureText(r).width));
        if (w < best) { best = w; rows = two; }
      }
    }
    // Three times, for a shadow that is dark enough in front of bright things.
    for (let n = 0; n < 3; n++) rows.forEach((r, i) => c.fillText(r, W / 2, H / 2 + SIZE * (0.36 + 1.28 * (i - (rows.length - 1) / 2)), W - 20));
    this.map.needsUpdate = true;
  }
}
