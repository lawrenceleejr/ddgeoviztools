// The ride: for children, and for anyone who has never held a game controller. vr/?ride gives it once,
// vr/?kiosk=ride to one visitor after the other. On a flat screen it is the same ride, seen from a seat (seat.js).
// Put the headset on, and after a moment in the dark it starts: in front of the detector, into
// it, two collisions, straight into the middle of the second until all of it is far smaller than an
// atom, and back. Captions tell all of it, and stay in front of whoever looks around. Nothing has to be pressed,
// and nothing that is pressed does anything. Afterwards they can explore by themselves.
//
// People are moved here, which the rest of the app never does. So that it agrees with them, they
// stand on a platform with a rail, which keeps still around them; it goes slowly, straight
// ahead, and does not turn. Wherever the view has to turn, it goes dark for a moment instead,
// and comes back in the direction they are looking.
import { BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CylinderGeometry, Group, LatheGeometry, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry, ShaderMaterial, SphereGeometry, Vector2, Vector3 } from 'three';
import { light, LIGHT } from './light.js';
import { FUSED } from './quanta.js';
import { Seat } from './seat.js';
import LINES from './ride.json';

const DARK = 1.5; // s before it starts
const FADE = 0.8; // s to go dark, and again to see
const [GLANCE, WORD] = [1.2, 0.36]; // s to find a caption, and for each word of it: the pace of a child
const STAYS = 0.8; // s that one stays after it has been read, if there is a pause: then there is only something to see
const [GOES, EMPTY] = [0.5, 0.15]; // s in which it fades, and then without any, so that the next one is seen to come
const CUT = 90; // degrees
const SITS = 1; // s that the headset is upright and still before it begins; ten times that is enough in any case
const OPENING = 0.35; // s: the pieces go one by one, so fast that it is one movement

const HERE = { stand: [5.0, 0, 3.25], look: [0, 0, 0], up: 3.1 }; // where the ride ends, so that nothing jumps

const SILICON = ['beampipe', 'vertex', 'inner', 'outer'];
const all = null;
const NONE = []; // dark, so that the light is the collision's own

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };

const ZOOM = 6.5; // s, into the middle of a collision that has happened
const DECAYS = 2.55; // s in the time of the diagram, when the Higgs boson turns into two photons
const LAP = 3.4; // rad/s, the two beams in the handrail: they meet in front every 1.8 s
const DEEP = 24; // times larger everything is at the end of it: 5.6 m from the middle become 23 cm

const PIECE = { goes: 0.18, comes: 0.45 }; // s from one part of the detector to the next, when it disappears and when it is built again

// Where the eyes are, m, and where they look; then line by line: `rest` s of quiet after it, `to`
// where they get to, `lit` the parts it is about, or none,
// `from` which caption of it, `bright` how much so, `slow` s in which that light comes, `event` the collision at its end, `wait` s
// after it is read, `point` at the middle until then, `zoom` into it after the line, `past` a collision that has happened,
// `run` the physics run starts, `shows` one of this kind (run.js) with caption `with`, `gone` and `back`: the detector,
// `music` how loud it is from here on. The story: a Higgs boson falls apart right away, so how can it be found? By what it
// turns into, which one sees again back at full size.
const SCENES = [
  {
    at: [9.8, 3.3, 6.4], look: [0, 0, 0], cut: 0, fade: 0.5,
    lines: [
      ['hello', { rest: 1, lit: NONE, music: 0.6 }], ['big', { rest: 0.9, lit: all, slow: 2.5, music: 0.9 }], ['beams', { rest: 0.9, beam: true }], ['quest', { rest: 1.2, beam: false, music: 0.5 }],
      ['open', { rest: OPENING + 3.2, opens: true, wait: 0.8, music: 0.9 }], ['onion', { rest: 0.5 }],
      ['tracker', { rest: 0.6, lit: SILICON }], ['magnet', { rest: 0.6, lit: ['solenoid'] }], ['catch', { rest: 0.6, lit: ['ecal', 'hcal'] }], ['muons', { rest: 0.8, lit: ['yoke'] }],
      ['float', { rest: 7.5, lit: all, to: [4.1, 2.7, 2.68], music: 1 }],
      ['watch', { rest: 4, event: 0, point: true, wait: 1, lit: NONE, slow: 2, music: 0.5 }], ['crash', { rest: 1, lit: all, from: 1, slow: 1.5, music: 0.8 }],
      ['another', { rest: 4, event: 2, lit: NONE, slow: 1.5, music: 0.5 }], ['zoom', { rest: ZOOM, zoom: true, lit: all, from: 1, slow: 1.5, music: 0.3 }],
    ],
  },
  {
    at: [0, 1.6, 0], look: [0, 0, -1], inside: 2, // a Higgs boson to two photons
    // The clock of the diagram: [line, s into it, where the diagram is then]
    clock: [['shrink', 0, 0], ['close', 0, 0.6], ['higgs', 0, FUSED], ['higgs', 1.5, 2.4], ['light', 0, DECAYS], ['light', 2.4, 4.1], ['light', 6, 6]],
    lines: [['shrink', { rest: 0.4 }], ['close', { rest: 0.3 }], ['higgs', { rest: 2, music: 0.8 }], ['mass', { rest: 0.6 }], ['light', { rest: 2 }]],
  },
  {
    at: [5.0, 3.1, 3.25], look: [0, 0, 0], within: true, cut: CUT,
    lines: [
      ['home', { rest: 0.6, past: 2, lit: NONE, music: 0.5 }], ['caught', { rest: 1.4, lit: ['ecal'], bright: 0.75, slow: 1.5, music: 0.9 }],
      ['many', { rest: 1, run: true, lit: all, slow: 1.5, music: 0.7, shows: 1, with: 2 }], ['muon', { rest: 1 }], ['pairs', { rest: 1, shows: 6, with: 0 }],
      ['plan', { rest: 2.4, gone: 1, music: 0.3 }], ['help', { rest: 4.2, back: 1.2, music: 1 }], ['yours', { rest: 0.6, music: 0.9 }],
    ],
  },
];

// In one's own room (AR) MAIA is a model that stands as far away as there is space for, and instead of floating
// into it one sees it grow, until it is all around. It is the same picture: everything is smaller and nearer.
const ROOM = {
  away: 2.05, // m, from the eyes to the middle, across the floor
  at: [12.2, 5.2, 8], // where the eyes are at first, in the detector's own m: clear of the handrail
  comes: 2, // s in which it grows out of nothing
  dim: { usual: 0.35, dark: 0.75, run: 0.55, micro: 0.75 }, // how much of the room's light is taken away
  dusk: 0.92, // and at most, between two scenes: one can always see where one is
};

/** From 0 to 1 in `time` at an even pace, but for the start and the stop. */
const travel = (t, time, soft = 2.5) => {
  const s = Math.min(soft, time / 2);
  const x = Math.min(time, Math.max(0, t));
  const far = (u) => (u < s ? (u * u) / (2 * s) : u - s / 2);
  return (x < time - s ? far(x) : time - s - far(time - x)) / (time - s);
};

/** A line in captions that fit. Short sentences share one: nobody can read a word and look at the same time. */
const captions = (text) => {
  const parts = [];
  for (const s of text.match(/[^.!?]+[.!?]+/g).map((p) => p.trim())) {
    if (parts.length && `${parts.at(-1)} ${s}`.length < 62) parts[parts.length - 1] += ` ${s}`; else parts.push(s);
  }
  return parts;
};

/** When everything happens, s from the start. Some of the words are others on a `screen`, and in one's own `room`. */
const plan = (where) => {
  let t = DARK;
  const words = Object.fromEntries(LINES.map((l) => [l.id, l[where] || l.text]));
  const scenes = SCENES.map((scene) => {
    const from = t;
    const lines = scene.lines.map(([id, o], i) => {
      let read = i ? t : t + 0.5; // when one can see again
      const parts = captions(words[id]).map((text) => { const from = read; read += GLANCE + WORD * text.split(' ').length; return { text, from, until: read + STAYS }; });
      read += o.wait ?? 0;
      const line = { id, parts, ...o, t, read, first: i === 0 };
      t = line.end = read + o.rest;
      return line;
    });
    // Each goes before the next comes, which is then there at once, with its sound.
    lines.flatMap((l) => l.parts).forEach((p, i, all) => { if (all[i + 1]) p.until = Math.min(p.until, all[i + 1].from - EMPTY); });
    for (const l of lines) if (l.event !== undefined || l.opens) l.parts.at(-1).until = Math.min(l.parts.at(-1).until, l.read); // nothing in front of a collision, or of the opening
    for (const l of lines) if (l.to) l.there = l.read + 0.9 * l.rest;
    const fade = scene.fade ?? FADE;
    lines.at(-1).end = t += fade;
    const at = (id) => lines.find((l) => l.id === id).t;
    return { ...scene, fade, lines, from, until: t, clock: scene.clock?.map(([id, s, q]) => [at(id) + s, q]) };
  });
  scenes.lines = scenes.flatMap((scene) => scene.lines);
  return scenes;
};
const PLANS = { hall: plan('hall'), screen: plan('screen'), room: plan('room') };

export class Ride {
  on = false;
  over = false;
  t = 0;
  beam = false; // the beams can be seen all the time
  lost = false; // the headset has changed its mind about where the floor is
  dark = 0; // what is left of it after the ride

  plan = PLANS.hall;
  flat = false; // on a screen, and not in a headset
  ar = false; // in one's own room
  paused = false;
  beat = 0; // rad, of what swells by itself
  saved = null;
  cracked = false; // it is opening
  sink = null; // how many parts of the detector are there, while it disappears or comes back
  near = 0; // how far inside the detector one is, of 1
  quick = false; // it is on the way to another line, which nobody sees or hears
  loose = false; // after the ride, before the controllers are picked up

  constructor(app) {
    this.app = app;
    this.car = new Car();
    this.car.visible = false;
    app.rig.add(this.car);
    this.arrow = new Lead();
    app.rig.add(this.arrow);
    for (const it of [this.car, this.arrow]) app.renderer.compile(it, app.camera, app.scene); // nothing may hitch later
    this.seat = new Seat(this);
    // It takes some of the light out of one's own room. Behind everything that is drawn.
    this.dusk = new Mesh(new SphereGeometry(80, 24, 16), new MeshBasicMaterial({ color: 0x000000, side: BackSide, transparent: true, opacity: 0, depthWrite: false }));
    this.dusk.renderOrder = -10;
    this.dusk.frustumCulled = this.dusk.visible = false;
    app.rig.add(this.dusk);
  }

  /** s, all of it. */
  get takes() { return this.plan.at(-1).until; }
  get lines() { return this.plan.lines; }
  get index() { return Math.max(0, this.lines.findLastIndex((l) => this.t >= l.t)); }

  start() {
    const { app } = this;
    this.end();
    this.flat = !app.renderer.xr.isPresenting;
    this.ar = !this.flat && app.roomy;
    this.plan = PLANS[this.flat ? 'screen' : this.ar ? 'room' : 'hall'];
    METAL.uniforms.uHoop.value = this.ar ? 1 : 0;
    this.on = true;
    this.paused = this.loose = false;
    this.over = this.lost = false;
    this.calmed = this.waited = 0;
    this.t = 0;
    this.scene = this.line = this.part = null;
    this.was = this.blink = this.astray = null;
    this.lit = app.groups.map(() => 1);
    app.input.reset();
    app.showLabels = app.showEvent = false;
    app.showCurrent();
    app.togglePanel(false);
    if (this.flat) this.seat.sit();
    this.veil(1);
    app.stayOn();
  }

  play(on = this.paused) { this.paused = !on; if (!on) this.app.music.foley?.strain(0); this.app.changed(); }

  /** To the beginning of another line. What has happened in its scene before happens at once. */
  go(i) {
    const to = this.lines[i];
    if (!this.on || this.over || !to) return;
    const { app } = this;
    const { paused } = this;
    const scene = this.plan.find((s) => s.lines.includes(to));
    this.leave();
    this.scene = this.line = this.part = this.blink = null;
    this.t = scene.from;
    this.paused = false;
    this.quick = true;
    while (this.t < to.t) {
      const dt = Math.min(0.1, to.t - this.t + 1e-6);
      this.step(dt);
      if (app.run.on) app.run.step(dt); else app.shot?.update(dt, false);
      app.inside.immerse.step(dt);
      if (app.inside.on) app.inside.update(dt);
    }
    this.step(1e-3);
    this.quick = false;
    this.paused = paused;
    if (this.flat) this.seat.tell();
  }

  /** Everything as the rest of the app expects it; `dark`: to come into view by and by.
   *  `go`: the physics run of the last scene goes on. */
  end(dark = false, go = false) {
    const { app } = this;
    this.dark = dark ? 1 : 0;
    this.veil(this.dark);
    this.car.visible = false;
    if (!go) this.dim(0, 1);
    if (!this.on) return;
    this.on = false;
    app.music.swell();
    this.leave(go);
    this.shine(() => 1, 1);
    if (!go && this.ar && app.roomy) app.place('table');
    if (this.flat) this.seat.rise(go);
    app.stayOn();
  }

  /** What the ride changes, to put it back when it ends early. */
  save() {
    const { app } = this;
    if (!this.on && !this.loose) this.saved = { cut: app.cut, labels: app.showLabels, event: app.run.on ? app.run.saved : app.showEvent };
  }

  undo() {
    const { app, saved } = this;
    if (!saved) return;
    this.saved = null;
    app.setCut(saved.cut);
    [app.showLabels, app.showEvent] = [saved.labels, saved.event];
    app.showCurrent();
  }

  /** The ride is over, and whoever took it has MAIA for themselves. The physics run goes on, with its histogram. */
  free() {
    const { app, flat, ar } = this;
    this.end(true, true);
    app.afresh(true);
    if (this.saved) app.showLabels = this.saved.labels; // whoever does without them still does
    if (ar) this.keep(); else if (!flat) app.standAt(HERE);
    if (!flat) this.stay();
    app.run.start(); // unless it is on
    app.run.play(true);
    app.run.saved = true;
    if (flat) this.saved = null;
    if (flat) { if (innerWidth > 1000 && innerHeight > 600) app.options.toggle(true); return; } // it is at the top of them
    app.togglePanel(false);
    app.spots[`${app.scenery} chart`] = [-0.84, 1.7, -0.1]; // beside the names, and nearer to the middle than usual
    app.toggleChart(true);
    app.input.laid.fill(null);
    this.loose = true;
  }

  /** From the platform of the ride down to the floor. */
  land() {
    this.saved = null;
    this.app.inside.leave(true); // or it would not be put down
    this.loose = this.car.visible = false;
    if (this.ar && this.app.roomy) { this.dim(0, 1); this.app.setCut(this.app.usualCut); this.app.place('table'); return; }
    if (this.app.renderer.xr.isPresenting) this.app.place('life'); // on the page the camera stands elsewhere
  }

  /** Once a frame, without a kiosk. */
  alone(dt) {
    if (this.on) { this.step(dt); if (this.over) this.free(); return; }
    this.appear(dt);
    if (this.loose && (this.app.panel.visible || this.app.input.grabbing > 0 || this.app.input.picked())) { this.land(); this.app.togglePanel(true); }
  }

  /** In the room it stays as large as it was, and where it was. */
  keep() {
    const { app } = this;
    const { at, look } = this.plan.at(-1);
    app.setCut(CUT);
    this.headAt = app.head.clone();
    this.front = Math.atan2(at[0] - look[0], at[2] - look[2]) - app.headYaw();
    this.stand(at);
  }

  /** Take this much of the room's light away. */
  dim(a, k) {
    const { material } = this.dusk;
    material.opacity += (a - material.opacity) * k;
    if (Math.abs(a - material.opacity) < 0.003) material.opacity = a;
    this.dusk.visible = material.opacity > 0;
    this.dusk.position.copy(this.app.head);
  }

  /** The platform is still there after the ride, without words. */
  stay() {
    const { car, app } = this;
    car.settle(app.head, app.headYaw(), false);
    car.sign.visible = false;
  }

  appear(dt) {
    if (this.ar && this.loose) this.dim(ROOM.dim.usual, 1 - Math.exp(-dt * 1.6));
    if (this.car.visible) this.lights(dt); // the run goes on, and one still stands on the platform
    if (!this.dark) return;
    this.dark = Math.max(0, this.dark - dt / FADE);
    this.veil(smooth(this.dark));
  }

  veil(a) {
    if (this.flat) { this.seat.dark(a); return; }
    if (this.ar) a = this.on && !this.blink && this.t < DARK + ROOM.comes ? 0 : Math.min(a, ROOM.dusk); // it begins with nothing in the room
    const { veil } = this.app.inside.immerse;
    veil.position.copy(this.app.head);
    veil.material.opacity = a;
    veil.visible = a > 0;
  }

  step(dt) {
    if (!this.on || this.over) return;
    const { app } = this;
    if (this.flat && !this.quick) this.seat.look(dt);
    if (this.paused) { if (this.flat) { this.seat.place(dt); this.seat.tell(); } return; }
    if (!this.flat && !this.worn(dt)) { if (this.ar) this.grow(1e-4); this.veil(1); return; }
    const t = (this.t += dt);
    const scene = this.plan.find((s) => t >= s.from && t < s.until);
    if (!scene) { this.over = t >= this.takes; if (this.ar && !this.over) this.grow(1e-4); this.veil(1); return; }
    if (scene !== this.scene) { this.leave(); this.enter(scene); }
    if (this.lost) this.settle();
    this.lost = false;
    if (!this.flat) this.again(dt, t);
    app.togglePanel(false);
    const line = scene.lines.findLast((l) => t >= l.t);
    if (line !== this.line) this.say(line);
    this.move();
    const part = line.parts.findLast((p) => t >= p.from) ?? line.parts[0];
    this.car.high = scene.inside !== undefined ? -0.5 : this.near > 0.5 ? 0.04 : 0.3; // rad; inside the detector what there is to see is lower
    this.car.tell(part, t, line.zoom ? line.read + 0.6 : scene.until - scene.fade);
    if (part !== this.part && t >= part.from) { this.part = part; if (!this.quick) app.music.foley?.tick(); } // there is something to read
    if (this.car.visible) this.lights(dt);
    this.arrow.step(dt, app, line.point ? t - line.parts.at(-1).from : -1, line.read - t);
    this.car.follow(app.headYaw(), dt);
    if (this.due && t >= this.due) this.opening();
    if (this.shows && t >= this.shows.at) { app.run.show(this.shows.kind, true); this.shows = null; }
    // The parts that a line is about are bright, and the others are not.
    const { lit, bright = 1.6, slow = 0.75 } = this.lamp(scene, t);
    const there = this.pieces(line, t);
    if (there === null) this.shine((id) => (!lit ? 1 : lit.includes(id) ? bright : 0.16), 1 - Math.exp(-dt * (3 / slow)));
    else this.shine((_, i) => clamp(there - i), 1 - Math.exp(-dt * (app.calm.matches ? 3 : 16)));
    this.load(line, t);
    if (scene.clock) this.pace(scene.clock, dt);
    if (this.ar) this.dim(ROOM.dim[scene.clock ? 'micro' : lit === NONE ? 'dark' : app.run.playing ? 'run' : 'usual'], 1 - Math.exp(-dt * 1.6));
    this.veil(Math.max(this.blink ? 1 : 0, 1 - smooth((t - scene.from) / FADE), smooth((t - scene.until + scene.fade) / scene.fade)));
    if (this.flat && !this.quick) { this.seat.caption(this.car.told, this.car.words.material.opacity); this.seat.place(dt); this.seat.tell(); }
  }

  /** How many parts of the detector are there, from the inside out, or null if it is not about that. The physics run
   *  stops while they are not, and goes on with the last one. */
  pieces(line, t) {
    const { app } = this;
    const all = app.groups.length;
    const { run } = app;
    const since = t - line.t - (line.gone ?? line.back ?? 0);
    let n = null;
    if (line.gone) n = all - clamp(since / (PIECE.goes * all)) * all;
    if (line.back) n = clamp(since / (PIECE.comes * all)) * all;
    if (n !== null && app.calm.matches) n = line.gone ? (since > 0 ? 0 : all) : since > 0 ? all : 0; // all of it at once, as light that fades
    if (line.gone && run.playing) { run.play(false); for (const e of run.seen) e.going ||= 1e-3; }
    if (line.back && n === all && !run.playing) { run.play(true); run.show(1, true); }
    const whole = n === null ? null : line.gone ? Math.ceil(n) : Math.floor(n);
    if (whole !== null && this.sink !== null && whole !== this.sink && !this.quick) app.music.foley?.place(whole > this.sink);
    this.sink = whole;
    return n;
  }

  /** Something is about to give: before the detector opens, before the first collision, and on the way into the second. */
  load(line, t) {
    const last = line.read - t;
    let p = 0;
    if (line.opens) p = last > 0 ? 0.8 * clamp(1 - last / 1.4) : 0;
    else if (line.event === 0) p = last > 0 ? clamp(1 - last / 3) : 0;
    else if (line.zoom && last < 0) p = 0.9 * clamp(-last / ZOOM) * clamp((line.end - t) / 0.5);
    this.app.music.foley?.strain(this.quick ? 0 : p);
  }

  /** The line that has last said which parts are bright. */
  lamp(scene, t) { return scene.lines.findLast((l) => l.lit !== undefined && t >= (l.from ? l.parts[l.from].from : l.t)) ?? {}; }

  /** The lights in the handrail show what happens. Two beams come from behind, one on each side, and meet in front
   *  when there is a collision, which then runs around the rail as a wave. During a physics run all of it is lit, and
   *  swells each time that the beams meet; each collision that can be seen sends its wave. In the diagram they keep
   *  its time: they meet when the two halves do, the rail is gold for as long as there is a Higgs boson, and what
   *  that turns into runs away on both sides. */
  lights(dt) {
    const { app, t } = this;
    const { run, inside } = app;
    const line = this.on ? this.line : null;
    const { uPulse, uWave, uSwell } = METAL.uniforms;
    const pulse = uPulse.value;
    const still = app.calm.matches;
    let [want, level, since, gone, strong] = [0, 0, Infinity, 0, 1]; // `gone`: how far the wave is, rad from the front
    this.beat = (this.beat + dt) % (2 * Math.PI);
    if (inside.immerse.on) {
      const q = inside.quanta.t;
      if (q < FUSED) { pulse.x = Math.PI * (0.55 + (0.45 * q) / FUSED); want = 1; }
      const held = q >= FUSED && q < DECAYS;
      level = still ? 0.5 : held ? 0.7 + 0.2 * Math.cos(this.beat * 5) + 0.9 * Math.exp(-(q - FUSED) * 12) : 0.12;
      if (q >= DECAYS) { gone = Math.PI * Math.min(1, (q - DECAYS) / 1.6) ** 1.5; strong = 1.2 * clamp((4.6 - q) / 0.9); since = 0; }
    } else if (run.on && run.playing) {
      if (still) level = 0.5;
      else {
        pulse.x = (pulse.x + dt * LAP) % (2 * Math.PI);
        want = 0.8;
        level = 0.18 + 0.72 * Math.exp((-1.5 * ((pulse.x + Math.PI) % (2 * Math.PI))) / LAP); // since they met in front
        since = run.flash;
      }
    } else if (line?.event !== undefined) {
      const last = line.read - t;
      pulse.x = Math.PI * (1 - Math.max(0, last) / Math.min(3, line.read - line.t));
      want = last > 0 && pulse.x > 0 ? 1 : 0;
      if (last <= 0) since = -last;
    } else if (line?.beam) { pulse.x = (pulse.x + dt * LAP) % (2 * Math.PI); want = 1; }
    else if (line?.opens && t >= line.read) since = t - line.read;
    else if (line?.back) { level = (0.5 * (this.sink ?? 0)) / app.groups.length; } // part by part
    else if (line?.zoom && t > line.read) level = 0.9 * clamp((t - line.read) / ZOOM) ** 2; // closer and closer
    if (still) want = 0;
    const k = 1 - Math.exp(-dt * (want ? 8 : 5));
    pulse.y += (want - pulse.y) * k;
    uSwell.value += (level - uSwell.value) * (1 - Math.exp(-dt * (level > uSwell.value ? 20 : 6)));
    if (since > 0 && since < Infinity) { gone = Math.min(Math.PI, since * 2.6); strong = 1.3 * Math.exp(-since * 1.5); }
    uWave.value.set(gone, still || since === Infinity ? 0 : strong);
  }

  enter(scene) {
    const { app } = this;
    this.scene = scene;
    this.line = null;
    METAL.uniforms.uSwell.value = METAL.uniforms.uPulse.value.y = 0; // it is dark now
    if (scene.lines[0].lit) this.shine(() => 0.16, 1);
    this.settle();
    this.move();
    if (scene.cut !== undefined) app.cutTo(scene.cut);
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
    inside.quanta.matrix.elements[13] += this.flat ? 0 : 0.16; // there are words under it
    inside.immerse.aim();
  }

  /** Where the head is now, and which way it looks, is where the ride has it. How tall someone is makes
   *  no difference to what they see, and a wrong floor none either. */
  settle() {
    const { app, scene } = this;
    const [x, , z] = scene.at;
    if (this.flat) this.seat.face();
    this.headAt = app.head.clone();
    this.headYaw = app.headYaw();
    this.front = Math.atan2(x - scene.look[0], z - scene.look[2]) - app.headYaw();
    this.car.settle(app.head, app.headYaw(), scene.inside !== undefined);
    if (this.flat) this.car.visible = false; // one sits in front of a screen, and the words are on the page
    if (app.inside.immerse.on) { app.inside.immerse.place(); this.raise(); }
  }

  /** Put the eyes, or where they were, at a place. */
  stand([x, y, z], zoom = 1) {
    const { rig } = this.app;
    if (this.ar) { // nearer, and as much smaller
      const size = ROOM.away / Math.hypot(x, z);
      this.grow(size * zoom);
      [x, y, z] = [x * size, y * size, z * size];
    }
    rig.rotation.y = this.front;
    _v.copy(this.headAt).applyAxisAngle(rig.up, rig.rotation.y);
    rig.position.set(x - _v.x, y - _v.y, z - _v.z);
    rig.updateMatrixWorld();
  }

  leave(go = false) {
    const { app } = this;
    app.inside.immerse.leave();
    app.inside.quanta.rate = 1;
    if (!go) {
      app.run.end();
      app.showEvent = false;
      app.showCurrent();
    }
    this.beam = this.arrow.visible = false;
    this.sink = null;
    app.music.foley?.strain(0);
    if (!this.ar) this.grow(1);
    this.due = 0;
    this.shows = null;
  }

  /** Whether the headset sits on a head by now. Before that, in someone's hands, it says nothing about where the eyes will be. */
  worn(dt) {
    if (this.t > 0) return true;
    const { head, headQuat: q } = this.app;
    this.was ??= { at: head.clone(), turn: q.clone() };
    const slow = head.distanceTo(this.was.at) < 0.1 * dt && q.angleTo(this.was.turn) < 0.3 * dt;
    this.was.at.copy(head); this.was.turn.copy(q);
    this.calmed = slow && 1 - 2 * (q.x ** 2 + q.z ** 2) > 0.8 ? this.calmed + dt : 0;
    this.waited += dt;
    return this.calmed > SITS || this.waited > 10 * SITS;
  }

  /** In the first lines the wearer may still be led to another spot. Then it goes dark for a
   *  moment, and the platform is under their feet again. */
  again(dt, t) {
    const { app, scene, line } = this;
    if (this.blink) {
      this.blink += dt;
      if (this.blink > 0.3) { this.headAt.copy(app.head); this.car.settle(app.head, this.headYaw, false); this.blink = 0; }
      return;
    }
    if (scene !== this.plan[0] || (line && line !== scene.lines[0] && line !== scene.lines[1])) return;
    this.astray = app.head.distanceTo(this.headAt) > 0.3 ? (this.astray ?? 0) + dt : 0;
    if (this.astray > 1) { this.astray = 0; this.blink = 1e-3; }
  }

  say(line) {
    const { app } = this;
    this.line = line;
    app.music.swell(this.lines.findLast((l) => l.t <= line.t && l.music)?.music);
    if (line.run) { app.run.start(); app.togglePanel(false); app.run.chart.visible = false; }
    if (line.past !== undefined) {
      app.eventIndex = line.past;
      app.showEvent = true;
      app.showCurrent(1); // without a sound, as it has happened
      app.shot?.update(30);
    }
    if (line.beam !== undefined) this.beam = line.beam;
    if (line.opens) this.due = line.read;
    if (line.shows) this.shows = { kind: line.shows, at: line.parts[line.with].from }; // with the words that name it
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
    if (!this.ar) app.studio.floor.scale.setScalar(size); // there is none in the room
  }

  /** The detector is cut open. */
  opening() {
    const k = this.app.calm.matches ? 1 : (this.t - this.due) / OPENING;
    if (!this.cracked && !this.quick && this.app.music.playing) this.app.music.foley?.thud();
    this.cracked = k < 1;
    this.app.cutTo(CUT * clamp(k) ** 2.4);
    if (k >= 1) this.due = 0;
  }

  /** Where the platform is now. */
  move() {
    const { app, scene, t } = this;
    this.near = scene.within ? 1 : 0;
    if (scene.inside !== undefined) return;
    const leg = scene.lines.find((l) => l.to);
    const k = !leg ? 0 : app.calm.matches ? (t >= leg.t ? 1 : 0) : travel(t - leg.t, leg.there - leg.t);
    if (leg) this.near = k;
    // On a screen one sees less to the sides, and so stays farther back.
    const { seat, flat } = this;
    const [from, to] = [flat ? seat.far(0.72, 1.2) : 1, flat ? seat.far(0.58) : 1];
    let { at } = scene;
    if (this.ar && leg) { // for a child, or someone who sits, it stands a little higher, and not so deep in the floor
      const [x, y, z] = ROOM.at;
      at = [x, Math.min(y, Math.max(1.5, ((this.headAt.y - 0.65) * Math.hypot(x, z)) / ROOM.away)), z];
    }
    // Everything grows around the collision, which to the eye is the same as getting smaller on the way
    // there. At an even pace each second makes it larger by the same factor.
    const last = scene.lines.at(-1);
    const zoom = last.zoom && !app.calm.matches ? DEEP ** travel(t - last.read, ZOOM + scene.fade, 2) : 1;
    const comes = this.ar && leg ? Math.max(1e-4, app.calm.matches ? 1 : smooth((t - scene.from) / ROOM.comes)) : 1;
    this.stand(at.map((v, i) => (leg ? v * from * (1 - k) + leg.to[i] * to * k : v * (scene.cut === 0 ? from : to))), zoom * comes);
    if (last.zoom && !this.ar) this.grow(zoom);
  }

  shine(want, k) {
    const { app } = this;
    const { detector, groups } = app;
    groups.forEach(({ id }, i) => {
      const to = want(id, i);
      const was = this.lit[i];
      this.lit[i] += (to - was) * k;
      if (Math.abs(to - this.lit[i]) < (to ? 0.004 : 0.1)) this.lit[i] = to; // one that goes is not there as a shadow for long
      if (!was !== !this.lit[i]) app.shadow.stale = true;
      detector.setPart(i, 0, app.sees(i) ? this.lit[i] : 0);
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

const ROUND = 0.85; // m, the radius of the platform
const RING = 0.82; // m, of the handrail around it

const [_v, _a, _b, _c, _d] = Array.from({ length: 5 }, () => new Vector3());
const _m = new Matrix4();

// Dark metal in the light of the same room as the detector. What kind of surface it is comes with
// the vertices: 0 plain, 1 the floor, turned on a lathe and 2 the handrail.
const METAL = new ShaderMaterial({
  uniforms: { ...light, uRail: { value: 1 }, uPulse: { value: new Vector2() }, uWave: { value: new Vector2() }, uSwell: { value: 0 }, uHoop: { value: 0 } },
  vertexShader: /* glsl */ `
attribute float aUp; // how far up it goes with the rail
attribute float aKind;
uniform float uRail;
varying vec3 vN, vP, vAt;
varying float vKind;
void main() {
  vec4 p = modelMatrix * vec4(position + vec3(0.0, aUp * uRail, 0.0), 1.0);
  vN = mat3(modelMatrix) * normal;
  vP = p.xyz;
  vAt = position;
  vKind = aKind;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
  fragmentShader: /* glsl */ `
${LIGHT}
uniform vec2 uPulse; // where the beams are in the rail, rad from behind, and how bright
uniform vec2 uWave; // and where the wave of a collision is, rad from the front
uniform float uSwell; // all of it
uniform float uHoop; // 1: only the edge of the floor, as there is one in the room
varying vec3 vN, vP, vAt;
varying float vKind;
const vec3 WARM = vec3(1.0, 0.62, 0.30), COOL = vec3(0.42, 0.66, 1.0), GOLD = vec3(1.0, 0.74, 0.36);
/** A line of this half width around 0, as much of it as the pixel holds. */
float line(float x, float w, float px) { return clamp((w + 0.5 * px - abs(x)) / px, 0.0, 1.0) * min(1.0, 2.0 * w / px); }
void main() {
  vec3 n = normalize(vN), v = normalize(cameraPosition - vP);
  float r = length(vAt.xz);
  float a = atan(vAt.x, -vAt.z); // 0 in front
  vec3 out_ = vec3(vAt.x, 0.0, vAt.z) / max(r, 1e-3);
  float px = max(fwidth(r), 1e-5), pa = max(length(vec2(dFdx(vAt.x), dFdx(vAt.z))) + length(vec2(dFdy(vAt.x), dFdy(vAt.z))), 1e-5);
  vec3 albedo = vec3(0.066, 0.068, 0.074);
  float rough = 0.38;
  vec3 glow = vec3(0.0);
  vec3 c;
  float back = 3.14159 - abs(a); // from behind, on both sides
  vec2 to = vec2(a < 0.0 ? back : 6.28318 - back, a < 0.0 ? 6.28318 - back : back); // on the way of each
  vec2 late = mod(uPulse.x - to, 6.28318);
  vec2 tail = exp(-late * 2.2) * uPulse.y;
  float ahead = (abs(a) - uWave.x) * (abs(a) > uWave.x ? 7.0 : 1.7); // steep in front, and it drags a tail
  vec3 lights = WARM * tail.x + COOL * tail.y + GOLD * (uWave.y * exp(-ahead * ahead) + 0.45 * uSwell);
  if (vKind > 1.5) {
    // Marks as on the ring of a lens: every 3 degrees, longer every 15, which is a sector of the detector.
    float deg = degrees(a);
    float top = smoothstep(0.7, 0.95, n.y);
    float one = (fract(deg / 3.0 + 0.5) - 0.5) * 0.05236 * r;
    float long_ = step(abs(fract(deg / 15.0 + 0.5) - 0.5), 0.1);
    float mark = line(one, 0.0007 + 0.0003 * long_, 0.7 * pa) * smoothstep(-0.5, 0.5, (r - mix(${(RING - 0.012).toFixed(4)}, ${(RING - 0.02).toFixed(4)}, long_)) / px) * smoothstep(0.5, -0.5, (r - ${(RING - 0.004).toFixed(4)}) / px);
    albedo = mix(albedo, vec3(0.75, 0.73, 0.70), 0.8 * mark * top);
    // And a groove with light in it, which is the ring that the muons go around in.
    float groove = line(r - ${(RING + 0.009).toFixed(4)}, 0.0034, px) * top;
    float wide = exp(-pow((r - ${(RING + 0.009).toFixed(4)}) / 0.016, 2.0)) * top;
    glow = (vec3(1.0, 0.86, 0.68) * 0.34 + 9.0 * lights) * groove + 2.4 * lights * wide;
  }
  if (vKind > 0.5 && vKind < 1.5) {
    if (uHoop > 0.5 && r < ${(ROUND - 0.05).toFixed(4)}) discard;
    // Turned on a lathe: the fine grooves spread a reflection across them.
    rough = 0.42;
    float ring = sin(r * 1400.0) * smoothstep(0.0045, 0.0015, px);
    n = normalize(n + out_ * 0.05 * ring);
    albedo *= 1.1;
    vec3 wide = 0.5 * (studio(reflect(-v, normalize(n + 0.22 * out_)), rough, 0.6) + studio(reflect(-v, normalize(n - 0.22 * out_)), rough, 0.6));
    c = albedo * (0.25 + wide * 0.9);
    glow = lights * 0.34 * exp((r - ${ROUND}) * 9.0) + (vec3(1.0, 0.86, 0.68) * 0.3 + 2.0 * lights) * line(r - ${(ROUND - 0.03).toFixed(4)}, 0.0016, px);
    c *= 1.0 - 0.6 * smoothstep(${(ROUND - 0.006).toFixed(4)}, ${ROUND.toFixed(4)}, r);
  } else {
    float edge = pow(1.0 - max(dot(n, v), 0.0), 5.0);
    c = albedo * (mix(GROUND, SKY, 0.5 + 0.5 * n.y) * 2.0 + KEY_C * 0.12 * max(dot(n, uKey), 0.0)) + mix(albedo * 1.3, vec3(1.0), 0.6 * edge) * studio(reflect(-v, n), rough, 0.8);
  }
  gl_FragColor = vec4(expose(c + glow) + grain(), 1.0);
}`,
});

const BELOW = 0.72; // m, the rail below the eyes
const W = 1024;
const H = 168;
const SIZE = 46; // px, of the type
const FAR = 2.1; // m, the words from the eyes
const WIDE = 2; // m
const ASIDE = 0.45; // rad that one can look away from the words before they come along
const SPRING = 3.4; // 1/s, how stiff: they are there after about a second and a half

const [GROWS, FLOWS] = [1.5, 0.6]; // s in which the arrow reaches the middle, and in which it then runs into it
const [NEAR, SHORT] = [1.5, 0.35]; // m from the eyes where it starts, and from the collision point where it ends
const [SHAFT, HEAD, ROUNDS] = [64, 28, 14]; // rings along the two, and sides

const LEAD = new ShaderMaterial({
  uniforms: { ...light, uA: { value: new Vector3() }, uB: { value: new Vector3() }, uC: { value: new Vector3() }, uEyes: { value: new Vector3() }, uSpan: { value: new Vector2() }, uInk: { value: 1 }, uBeat: { value: -1 } },
  transparent: true,
  depthWrite: false,
  vertexShader: /* glsl */ `
attribute vec4 aWhere; // along the shaft, along the head, around, and 1 for the glow about it
uniform vec3 uA, uB, uC, uEyes; // the curve, in the space of the rig
uniform vec2 uSpan; // the part of it that is there
varying vec3 vN, vP;
varying vec2 vAt; // along all of it, glow
vec3 curve(float t) { return mix(mix(uA, uB, t), mix(uB, uC, t), t); }
/** Thinner with the distance, but not as much as it looks: the far end is the one that matters. */
float girth(vec3 p) { return 0.0125 * pow(distance(p, uEyes), 0.65); }
void main() {
  vec3 tip = curve(uSpan.y);
  float whole = max(length(uB - uA) + length(uC - uB), 0.1);
  float head = min(13.0 * girth(tip) / whole, 0.5 * (uSpan.y - uSpan.x));
  float base = uSpan.y - head;
  float t = aWhere.y > 0.0 ? mix(base, uSpan.y, aWhere.y) : mix(uSpan.x, base, aWhere.x);
  vec3 p = curve(t);
  vec3 along = normalize(mix(uB - uA, uC - uB, t));
  vec3 side = normalize(cross(along, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(side, along);
  // The shaft grows out of nothing, and widens into a slender head.
  float u = clamp((t - uSpan.x) / max(uSpan.y - uSpan.x, 1e-4), 0.0, 1.0);
  float h = aWhere.y;
  float wide = h > 0.0 ? (1.0 + 1.9 * smoothstep(0.0, 0.16, h)) * pow(1.0 - h, 0.85) : smoothstep(0.0, 0.5, u);
  float r = girth(p) * wide * (aWhere.w > 0.5 ? 3.0 : 1.0);
  vec3 n = cos(aWhere.z) * side + sin(aWhere.z) * up;
  vec4 at = modelMatrix * vec4(p + n * r, 1.0);
  vN = mat3(modelMatrix) * n;
  vP = at.xyz;
  vAt = vec2(u, aWhere.w);
  gl_Position = projectionMatrix * viewMatrix * at;
}`,
  fragmentShader: /* glsl */ `
${LIGHT}
uniform float uInk, uBeat;
varying vec3 vN, vP;
varying vec2 vAt;
void main() {
  float face = clamp(dot(normalize(vN), normalize(cameraPosition - vP)), 0.0, 1.0);
  float beat = exp(-pow((vAt.x - uBeat) * 7.0, 2.0)); // a pulse that runs to the point
  vec3 c = mix(vec3(1.3, 0.72, 0.38), vec3(3.4, 2.9, 2.35), smoothstep(0.0, 0.75, face)) * (1.0 + 1.2 * beat);
  float a = smoothstep(0.0, 0.45, vAt.x);
  if (vAt.y > 0.5) { c = vec3(2.2, 1.5, 0.9); a *= (0.2 + 0.25 * beat) * face * face * face; }
  gl_FragColor = vec4(expose(c) + grain(), a * uInk);
}`,
});

/** A line of light to the collision point. It starts where whoever rides is looking, grows towards the
 *  middle, and at last runs into it, as the muons do. */
class Lead extends Mesh {
  constructor() {
    const g = new BufferGeometry();
    const [where, index] = [[], []];
    for (const glow of [1, 0]) {
      const from = where.length / 4;
      for (let i = 0; i <= SHAFT + HEAD; i++) for (let k = 0; k <= ROUNDS; k++) where.push(Math.min(1, i / SHAFT), Math.max(0, i - SHAFT) / HEAD, (k / ROUNDS) * 2 * Math.PI, glow);
      for (let i = 0; i < SHAFT + HEAD; i++) for (let k = 0; k < ROUNDS; k++) {
        const a = from + i * (ROUNDS + 1) + k;
        index.push(a, a + 1, a + ROUNDS + 1, a + 1, a + ROUNDS + 2, a + ROUNDS + 1);
      }
    }
    g.setAttribute('position', new BufferAttribute(new Float32Array((where.length / 4) * 3), 3));
    g.setAttribute('aWhere', new BufferAttribute(new Float32Array(where), 4));
    g.setIndex(index);
    super(g, LEAD);
    this.frustumCulled = false;
    this.renderOrder = 4;
    this.visible = false;
    this.from = new Vector3(); // the direction of its start from the eyes
    this.tip = new Vector3();
  }

  /** `t` s since it began, `left` s until the collision. */
  step(dt, app, t, left) {
    const was = this.visible;
    this.visible = t >= 0 && left > 0;
    if (!this.visible) return;
    const { uA, uB, uC, uEyes, uSpan, uInk, uBeat } = LEAD.uniforms;
    const { head, headQuat, rig } = app;
    const still = app.calm.matches;
    const middle = _v.setFromMatrixPosition(app.world.matrix).applyMatrix4(_m.copy(rig.matrixWorld).invert());
    const far = middle.distanceTo(head);
    const to = _a.copy(middle).sub(head).normalize();
    const gaze = _b.set(0, 0, -1).applyQuaternion(headQuat);
    const off = gaze.angleTo(to);
    // For someone who looks there already it comes from above and to the left. Otherwise it starts in front of their eyes.
    const aside = _c.set(to.z, 0, -to.x).normalize().multiplyScalar(0.9);
    aside.y = 0.45;
    aside.lerp(gaze, smooth((off - 0.35) / 0.4));
    aside.addScaledVector(to, -aside.dot(to)).normalize();
    const turn = Math.max(0.62, off - 0.12);
    const way = (angle, out) => out.copy(to).multiplyScalar(Math.cos(angle)).addScaledVector(aside, Math.sin(angle));
    way(turn, _d);
    if (was) this.from.lerp(_d, 1 - Math.exp(-dt * 1.5)).normalize(); else this.from.copy(_d);
    uEyes.value.copy(head);
    uA.value.copy(head).addScaledVector(this.from, NEAR);
    uB.value.copy(head).addScaledVector(way(0.5 * turn, _d), 0.6 * far);
    uB.value.y += 0.1 * far;
    uC.value.copy(middle).add(_d.copy(uB.value).sub(middle).setLength(SHORT));
    const grown = still ? 1 : 1 - (1 - clamp(t / GROWS)) ** 3;
    uSpan.value.set(still ? 0 : clamp(1 - left / FLOWS) ** 2, 0.04 + 0.96 * grown);
    uInk.value = still ? Math.min(clamp(t / 0.3), clamp(left / 0.3)) : clamp(t / 0.15) * clamp(left / 0.1);
    uBeat.value = still || t < GROWS ? -1 : ((t - GROWS) / 0.9) % 1 * 1.4 - 0.2;
    const q = uSpan.value.y;
    this.tip.copy(uA.value).multiplyScalar((1 - q) ** 2).addScaledVector(uB.value, 2 * q * (1 - q)).addScaledVector(uC.value, q * q);
  }
}

/** The platform, the rail around it, and the words, which stand still in front of whoever rides. */
class Car extends Group {
  constructor() {
    super();
    const [pos, nor, kind, up, index] = [[], [], [], [], []];
    const add = (g, of, lift) => {
      const from = pos.length / 3;
      const [p, n] = [g.attributes.position, g.attributes.normal];
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        kind.push(of);
        up.push(lift(p.getY(i)));
      }
      index.push(...[...g.index.array].map((i) => i + from));
    };
    // The floor, the handrail, which is flat on top with round edges, and three feet for it, none of them in front.
    add(new RingGeometry(0.001, ROUND, 96, 8).rotateX(-Math.PI / 2), 1, () => 0);
    add(new CylinderGeometry(ROUND, ROUND - 0.03, 0.05, 96, 1, true).translate(0, -0.025, 0), 0, () => 0);
    const profile = Array.from({ length: 29 }, (_, i) => {
      const a = (i / 28) * 2 * Math.PI;
      const soft = (x) => Math.sign(x) * Math.abs(x) ** 0.45;
      return new Vector2(RING + 0.028 * soft(Math.cos(a)), 0.011 * soft(Math.sin(a)));
    });
    add(new LatheGeometry(profile, 128), 2, () => 1);
    for (const a of [1, 3, 5].map((k) => (k * Math.PI) / 3)) {
      add(new BoxGeometry(0.022, 0.002, 0.007).rotateY(-a).translate((RING) * Math.sin(a), 0, -RING * Math.cos(a)), 0, (y) => (y > 0 ? 0.99 : 0));
    }
    const g = new BufferGeometry();
    for (const [name, data, n] of [['position', pos, 3], ['normal', nor, 3], ['aKind', kind, 1], ['aUp', up, 1]]) g.setAttribute(name, new BufferAttribute(new Float32Array(data), n));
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
  }

  /** Under the head, and turned the way it looks. The words are above what there is to see, or `below`. */
  settle(head, yaw, below) {
    this.visible = true;
    // Where the headset says that the floor is, unless nobody can be that tall, or that small.
    const tall = Math.min(2, Math.max(0.9, head.y));
    this.position.set(head.x, head.y - tall, head.z);
    this.rotation.y = yaw;
    METAL.uniforms.uRail.value = Math.max(0.3, tall - BELOW);
    const a = below ? -0.5 : 0.3;
    this.sign.rotation.y = this.goal = this.speed = 0;
    this.coming = false;
    this.sign.visible = true;
    this.tall = tall;
    this.hang(a);
    this.updateMatrixWorld(true);
  }

  /** The words this far above the eyes, rad. */
  hang(a) {
    this.high = a;
    this.words.position.set(0, this.tall + FAR * Math.sin(a), -FAR * Math.cos(a));
    this.words.rotation.x = a;
  }

  /** The words come along with someone who looks around, once they are off to the side. They move like
   *  something with weight on a soft spring that does not swing: they gather speed, and come to rest. */
  follow(yaw, dt) {
    const { rotation } = this.sign;
    const round = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const look = yaw - this.rotation.y;
    const off = round(look - rotation.y);
    if (Math.abs(off) > ASIDE) this.coming = true;
    if (this.coming) this.goal = look;
    if (Math.abs(off) < 0.03 && Math.abs(this.speed) < 0.06) this.coming = false; // the spring still takes them to where that was
    const x = round(rotation.y - this.goal);
    const c = this.speed + SPRING * x;
    const e = Math.exp(-SPRING * dt);
    rotation.y += (x + c * dt) * e - x;
    this.speed = (this.speed - SPRING * c * dt) * e;
  }

  /** The caption to read at `t`. Each is there at once, with a sound, and fades away; the last is gone at `end`. */
  tell({ text, from, until }, t, end) {
    if (text !== this.told) { this.told = text; this.write(text); this.hang(this.high); }
    this.words.material.opacity = t < from ? 0 : clamp((Math.min(end, until) - t) / GOES);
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
