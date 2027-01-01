// The ride: for children, and for anyone who has never held a game controller (vr/?kiosk=ride).
// Put the headset on, and after a moment in the dark it starts: in front of the detector, into
// it, a collision, down a roller coaster into the next one until all of it is far smaller than an
// atom, and back. Captions tell all of it, and stay in front of whoever looks around. Nothing has to be pressed,
// and nothing that is pressed does anything. Afterwards they can explore by themselves.
//
// People are moved here, which the rest of the app never does. So that it agrees with them, they
// stand on a platform with a rail, which keeps still around them; it goes slowly, straight
// ahead, and does not turn. Wherever the view has to turn, it goes dark for a moment instead,
// and comes back in the direction they are looking. The coaster is the exception, and short.
import { BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, Color, CylinderGeometry, Group, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, ShaderMaterial, TorusGeometry, Vector3 } from 'three';
import LINES from './ride.json';

const DARK = 1.5; // s before it starts
const FADE = 0.8; // s to go dark, and again to see
const [GLANCE, WORD] = [0.8, 0.36]; // s to find a caption, and for each word of it: the pace of a child
const CUT = 90; // degrees
const OPENING = 0.7; // s: the pieces go one by one, so fast that it is one movement

const SILICON = ['beampipe', 'vertex', 'inner', 'outer'];
const all = null;

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };

// The coaster, as the eyes go, m. It starts high above the opening and ends at the collision.
const TRACK = new CatmullRomCurve3([[8.8, 6.0, 6.6], [7.6, 5.95, 5.9], [6.4, 4.1, 4.4], [5.2, 3.1, 3.6], [4.5, 3.7, 2.7], [3.8, 2.5, 2.1], [3.0, 2.6, 1.45], [1.75, 1.2, 0.78], [0.25, 0.135, 0.11]].map((p) => new Vector3(...p)), false, 'centripetal');
/** How many times smaller one is at `p`: the last of the way takes no less for being shorter. */
const shrunk = (p) => (1 + (4.5 / p.length()) ** 4) ** 0.25;
/** The whole of it, a place for each 1/90 s. A car without a motor: what it loses in height it gains in speed. */
const COASTER = (() => {
  const n = 1500;
  const at = TRACK.getSpacedPoints(n);
  const step = TRACK.getLength() / n;
  const places = [];
  let way = 0;
  while (way < n) {
    const p = at[Math.floor(way)].clone().lerp(at[Math.min(n, Math.floor(way) + 1)], way % 1);
    const ahead = at[Math.min(n, Math.floor(way) + 60)].clone().sub(p);
    const speed = Math.min(0.5 + places.length / 90, 1) * Math.sqrt(0.5 + 4.2 * Math.max(0, at[0].y - p.y)) * 0.95;
    // It looks along the track, and from the last hill on at where it ends.
    const near = smooth((8 - p.length()) / 4);
    places.push({ p, size: shrunk(p), yaw: Math.atan2(-ahead.x, -ahead.z) * (1 - near) + Math.atan2(p.x, p.z) * near, pitch: Math.atan2(ahead.y, Math.hypot(ahead.x, ahead.z)), speed });
    way += speed / shrunk(p) / 90 / step;
  }
  // The view turns later and less than the track does.
  const first = Math.atan2(at[0].x, at[0].z); // one starts with the collision straight ahead
  let yaw = first;
  for (const q of places) { yaw += (q.yaw - yaw) / 45; q.turn = yaw - first; }
  return places;
})();
const DOWN = COASTER.length / 90; // s

// Where the eyes are, m, and where they look; then line by line: `rest` s of quiet after it, `to`
// where they get to, `lit` the parts it is about, `event` the collision at its end, `count` s for each of its words.
const SCENES = [
  {
    at: [9.8, 3.3, 6.4], look: [0, 0, 0], cut: 0,
    lines: [
      ['hello', { rest: 1 }], ['big', { rest: 0.9 }], ['beams', { rest: 0.9, beam: true }], ['open', { rest: OPENING + 1.3, opens: true, beam: false }], ['onion', { rest: 0.5 }],
      ['tracker', { rest: 0.8, lit: SILICON }], ['magnet', { rest: 0.8, lit: ['solenoid'] }], ['catch', { rest: 0.8, lit: ['ecal', 'hcal'] }], ['muons', { rest: 0.9, lit: ['yoke'] }],
      ['float', { rest: 7.5, lit: all, to: [4.1, 2.7, 2.68] }],
      ['watch', { rest: 0.5 }], ['count', { rest: 3.2, event: 0, count: 1 }], ['crash', { rest: 1 }], ['another', { rest: 4.5, event: 4 }],
    ],
  },
  {
    at: COASTER[0].p.toArray(), look: [0, 0, 0], cut: CUT, coaster: true, fade: 0.3,
    lines: [['hold', { rest: DOWN - 0.3, beam: true }]],
  },
  {
    at: [0, 1.6, 0], look: [0, 0, -1], inside: 2, // a Higgs boson to two photons
    // The clock of the diagram: [line, s into it, where the diagram is then]
    clock: [['shrink', 0, 0], ['higgs', 0, 0.6], ['higgs', GLANCE + 2.9, 1.95], ['light', 0, 2.55], ['light', 2.4, 4.1], ['light', 6, 6]],
    lines: [['shrink', { rest: 0.4 }], ['higgs', { rest: 0.4 }], ['light', { rest: 2 }]],
  },
  {
    at: [5.0, 3.1, 3.25], look: [0, 0, 0], run: true, cut: CUT,
    lines: [['many', { rest: 1.2 }], ['search', { rest: 1 }], ['plan', { rest: 1.2 }], ['yours', { rest: 0.6 }]],
  },
];

/** From 0 to 1 in `time` at an even pace, but for the start and the stop. */
const travel = (t, time, soft = 2.5) => {
  const s = Math.min(soft, time / 2);
  const x = Math.min(time, Math.max(0, t));
  const far = (u) => (u < s ? (u * u) / (2 * s) : u - s / 2);
  return (x < time - s ? far(x) : time - s - far(time - x)) / (time - s);
};

/** A line in captions that fit. Short sentences share one: nobody can read a word and look at the same time. */
const captions = (text, apart) => {
  const parts = [];
  for (const s of text.match(/[^.!?]+[.!?]+/g).map((p) => p.trim())) {
    if (!apart && parts.length && `${parts.at(-1)} ${s}`.length < 62) parts[parts.length - 1] += ` ${s}`; else parts.push(s);
  }
  return parts;
};

/** When everything happens, s from the start. */
export const PLAN = (() => {
  let t = DARK;
  const words = Object.fromEntries(LINES.map((l) => [l.id, l]));
  return SCENES.map((scene) => {
    const from = t;
    const lines = scene.lines.map(([id, o], i) => {
      let read = i ? t : t + 0.5; // when one can see again
      const parts = captions(words[id].text, o.count).map((text) => { const from = read; read += o.count ?? GLANCE + WORD * text.split(' ').length; return { text, from }; });
      const line = { id, parts, ...o, t, read, first: i === 0 };
      t = read + o.rest;
      return line;
    });
    for (const l of lines) if (l.to) l.there = l.read + 0.9 * l.rest;
    const fade = scene.fade ?? FADE;
    t += fade;
    const at = (id) => lines.find((l) => l.id === id).t;
    return { ...scene, fade, lines, from, until: t, clock: scene.clock?.map(([id, s, q]) => [at(id) + s, q]) };
  });
})();
export const TAKES = PLAN.at(-1).until; // s

export class Ride {
  on = false;
  over = false;
  t = 0;
  beam = false; // the beams can be seen all the time
  lost = false; // the headset has changed its mind about where the floor is
  dark = 0; // what is left of it after the ride

  takes = TAKES;

  constructor(app) {
    this.app = app;
    this.car = new Car();
    this.car.visible = false;
    app.rig.add(this.car);
    this.track = new Mesh(rails(), RAILS);
    this.track.frustumCulled = false;
    this.track.visible = false;
    app.world.add(this.track);
    for (const it of [this.car, this.track]) app.renderer.compile(it, app.camera, app.scene); // nothing may hitch later
  }

  start() {
    const { app } = this;
    this.end();
    this.on = true;
    this.over = this.lost = false;
    this.t = 0;
    this.scene = this.line = null;
    this.lit = app.groups.map(() => 1);
    app.input.reset();
    app.showLabels = app.showEvent = false;
    app.showCurrent();
    app.togglePanel(false);
    this.veil(1);
  }

  /** Everything as the rest of the app expects it; `dark`: to come into view by and by. */
  end(dark = false) {
    const { app } = this;
    this.dark = dark ? 1 : 0;
    this.veil(this.dark);
    if (!this.on) return;
    this.on = false;
    this.leave();
    this.car.visible = false;
    this.shine(() => 1, 1);
  }

  /** What comes after the ride. */
  appear(dt) {
    if (!this.dark) return;
    this.dark = Math.max(0, this.dark - dt / FADE);
    this.veil(smooth(this.dark));
  }

  veil(a) {
    const { veil } = this.app.inside.immerse;
    veil.position.copy(this.app.head);
    veil.material.opacity = a;
    veil.visible = a > 0;
  }

  step(dt) {
    if (!this.on || this.over) return;
    const { app } = this;
    const t = (this.t += dt);
    const scene = PLAN.find((s) => t >= s.from && t < s.until);
    if (!scene) { this.over = t >= TAKES; this.veil(1); return; }
    if (scene !== this.scene) { this.leave(); this.enter(scene); }
    if (this.lost) this.settle();
    this.lost = false;
    app.togglePanel(false);
    const line = scene.lines.findLast((l) => t >= l.t);
    if (line !== this.line) this.say(line);
    this.move();
    this.car.tell(line.parts.findLast((p) => t >= p.from) ?? line.parts[0], t, scene.coaster ? line.read + 0.6 : scene.until - scene.fade);
    this.car.follow(app.headYaw(), dt);
    if (this.due && t >= this.due) this.opening();
    // The parts that a line is about are bright, and the others are not.
    const { lit } = scene.lines.findLast((l) => t >= l.t && l.lit !== undefined) ?? {};
    this.shine((id) => (!lit ? 1 : lit.includes(id) ? 1.6 : 0.16), 1 - Math.exp(-dt * 4));
    if (scene.clock) this.pace(scene.clock, dt);
    this.veil(Math.max(1 - smooth((t - scene.from) / FADE), smooth((t - scene.until + scene.fade) / scene.fade)));
  }

  enter(scene) {
    const { app } = this;
    this.scene = scene;
    this.line = null;
    this.settle();
    this.move();
    if (scene.cut !== undefined) app.cutTo(scene.cut);
    this.track.visible = !!scene.coaster;
    if (scene.run) { app.run.start(); app.togglePanel(false); app.run.chart.visible = false; }
    if (scene.inside !== undefined) this.micro();
  }

  micro() {
    const { app } = this;
    app.eventIndex = this.scene.inside;
    app.showEvent = true;
    app.inside.immerse.cross(true);
    this.raise();
  }

  raise() {
    const { inside } = this.app;
    inside.quanta.matrix.elements[13] += 0.16; // there are words under it
    inside.immerse.aim();
  }

  /** Where the head is now, and which way it looks, is where the ride has it. How tall someone is makes
   *  no difference to what they see, and a wrong floor none either. */
  settle() {
    const { app, scene } = this;
    const [x, , z] = scene.at;
    this.headAt = app.head.clone();
    this.front = Math.atan2(x - scene.look[0], z - scene.look[2]) - app.headYaw();
    this.car.settle(app.head, app.headYaw(), scene.inside !== undefined);
    if (app.inside.immerse.on) { app.inside.immerse.place(); this.raise(); }
  }

  /** Put the eyes, or where they were, at a place. */
  stand([x, y, z], turn = 0) {
    const { rig } = this.app;
    rig.rotation.y = this.front + turn;
    _v.copy(this.headAt).applyAxisAngle(rig.up, rig.rotation.y);
    rig.position.set(x - _v.x, y - _v.y, z - _v.z);
    rig.updateMatrixWorld();
  }

  leave() {
    const { app } = this;
    app.inside.immerse.leave();
    app.inside.quanta.rate = 1;
    app.run.end();
    app.showEvent = false;
    app.showCurrent();
    app.music.foley?.rush(0);
    this.track.visible = this.beam = false;
    this.grow(1);
    this.car.tilt(0);
    this.due = 0;
  }

  say(line) {
    const { app } = this;
    this.line = line;
    if (line.beam !== undefined) this.beam = line.beam;
    if (line.opens) this.due = line.read;
    if (line.event !== undefined) {
      app.eventIndex = line.event;
      app.showEvent = true;
      app.showCurrent(line.read - this.t);
    }
  }

  /** The detector, and the floor it is in, this many times as large. */
  grow(size) {
    const { app } = this;
    app.moveWorld(_m.makeScale(size, size, size));
    app.studio.floor.scale.setScalar(size);
  }

  /** The detector is cut open. */
  opening() {
    const k = this.app.calm.matches ? 1 : (this.t - this.due) / OPENING;
    this.app.cutTo(CUT * clamp(k) ** 2.4);
    if (k >= 1) this.due = 0;
  }

  /** Where the platform is now. */
  move() {
    const { app, scene, t } = this;
    if (scene.coaster) { this.slide(); return; }
    if (scene.inside !== undefined) return;
    const leg = scene.lines.find((l) => l.to);
    const k = !leg ? 0 : app.calm.matches ? (t >= leg.t ? 1 : 0) : travel(t - leg.t, leg.there - leg.t);
    this.stand(scene.at.map((v, i) => v + (leg ? leg.to[i] - v : 0) * k));
  }

  /** Down the coaster. The detector grows, which to the eye is the same as if one got smaller. */
  slide() {
    const { app } = this;
    const since = app.calm.matches ? 0 : Math.max(0, this.t - this.scene.lines[0].read);
    const { p, size, turn, pitch, speed } = COASTER[Math.min(COASTER.length - 1, Math.floor(since * 90))];
    this.grow(size);
    this.stand(_w.copy(p).multiplyScalar(size).toArray(), turn);
    this.car.tilt(since ? Math.max(-0.22, Math.min(0.12, pitch * 0.4)) * Math.min(1, since) : 0);
    app.music.foley?.rush(since ? Math.min(1, speed / 5) : 0);
    if (since && !this.hit && this.t > this.scene.until - 0.35) { this.hit = true; app.collide(); }
    if (!since) this.hit = false;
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

const _v = new Vector3();
const _w = new Vector3();
const _m = new Matrix4();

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

// The rails of the coaster, in the detector's coordinates. They get thinner as one gets smaller.
const RAILS = new ShaderMaterial({
  uniforms: { uRail: { value: 1.6 } }, // m, from the eyes down to them
  vertexShader: METAL.vertexShader.replace('vec3(0.0, aUp * uRail, 0.0)', 'vec3(0.0, -aUp * uRail, 0.0)'),
  fragmentShader: METAL.fragmentShader,
});

function rails() {
  const [pos, nor, col, up, index] = [[], [], [], [], []];
  const brass = new Color('#c79a55');
  const dark = new Color('#4a4038');
  const UP = new Vector3(0, 1, 0);
  const tube = (points, radius, color) => { // through [place, how many times smaller]
    const first = pos.length / 3;
    points.forEach(([p, size], i) => {
      const along = points[Math.min(points.length - 1, i + 1)][0].clone().sub(points[Math.max(0, i - 1)][0]).normalize();
      const side = new Vector3().crossVectors(along, UP).normalize();
      const over = new Vector3().crossVectors(side, along);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * 2 * Math.PI;
        const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(over, Math.sin(a));
        pos.push(...p.clone().addScaledVector(n, radius / size).toArray());
        nor.push(...n.toArray());
        col.push(color.r, color.g, color.b);
        up.push(1 / size);
        if (i) { const [b, c] = [first + (i - 1) * 6, first + i * 6]; const l = (k + 1) % 6; index.push(b + k, b + l, c + k, b + l, c + l, c + k); }
      }
    });
  };
  // Evenly along it for whoever is on it.
  const places = [];
  for (let u = 0; u < 1; u += 0.12 / shrunk(TRACK.getPointAt(Math.min(1, u))) / TRACK.getLength()) {
    const p = TRACK.getPointAt(u);
    const along = TRACK.getTangentAt(u);
    places.push({ p, size: shrunk(p), side: new Vector3().crossVectors(along, UP).normalize() });
  }
  const beside = ({ p, size, side }, x) => [p.clone().addScaledVector(side, x / size), size];
  for (const x of [-0.45, 0.45]) tube(places.map((q) => beside(q, x)), 0.03, brass);
  places.forEach((q, i) => { if (i % 5 === 0) tube([beside(q, -0.45), beside(q, 0.45)], 0.02, dark); });
  const g = new BufferGeometry();
  for (const [name, data, n] of [['position', pos, 3], ['normal', nor, 3], ['aColor', col, 3], ['aUp', up, 1]]) g.setAttribute(name, new BufferAttribute(new Float32Array(data), n));
  g.setIndex(index);
  return g;
}

const ROUND = 0.85; // m, the radius of the platform
const BELOW = 0.72; // m, the rail below the eyes
const W = 1024;
const H = 168;
const SIZE = 46; // px, of the type
const FAR = 2.1; // m, the words from the eyes
const WIDE = 2; // m
const ASIDE = 0.45; // rad that one can look away from the words before they come along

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
    this.sign = new Group().add(this.words);
    this.add(this.body, this.sign);
    this.body.rotation.order = 'YXZ';
  }

  /** Under the head, and turned the way it looks. The words are above what there is to see, or `below`. */
  settle(head, yaw, below) {
    this.visible = true;
    // Where the headset says that the floor is, unless nobody can be that tall, or that small.
    const tall = Math.min(2, Math.max(0.9, head.y));
    this.position.set(head.x, head.y - tall, head.z);
    this.rotation.y = yaw;
    METAL.uniforms.uRail.value = Math.max(0.3, tall - BELOW);
    RAILS.uniforms.uRail.value = tall + 0.1;
    const a = below ? -0.5 : 0.3;
    this.sign.rotation.y = 0;
    this.words.position.set(0, tall + FAR * Math.sin(a), -FAR * Math.cos(a));
    this.words.rotation.x = a;
    this.updateMatrixWorld(true);
  }

  /** It leans with the track; whoever stands on it does not. */
  tilt(angle) { this.body.rotation.x = angle; }

  /** The words come along with someone who looks around, slowly, once they are off to the side. */
  follow(yaw, dt) {
    const { sign } = this;
    const off = Math.atan2(Math.sin(yaw - this.rotation.y - sign.rotation.y), Math.cos(yaw - this.rotation.y - sign.rotation.y));
    if (Math.abs(off) > ASIDE) this.coming = true;
    if (Math.abs(off) < 0.05) this.coming = false;
    if (this.coming) sign.rotation.y += off * (1 - Math.exp(-dt * 3));
  }

  /** The caption to read at `t`. Each comes up gently, and the last is gone at `end`. */
  tell({ text, from }, t, end) {
    if (text !== this.told) { this.told = text; this.write(text); }
    this.words.material.opacity = Math.min(clamp((t - from) / 0.3), clamp((end - t) / 0.4));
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
