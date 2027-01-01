// Explore MAIA: a timed tour. The detector bursts open, then is put together
// again from the inside out, one system at a time, around the collision point.
//
// On a screen the camera moves. In a headset nobody is moved: the detector
// changes size in front of you, and what you stand on stays where it is.
import { Matrix4, Quaternion, Vector3 } from 'three';

// `parts` arrive at a stop. `size` is half the width and height to fit in view
// and `at` the point in the middle, m; `from` the camera's azimuth from the
// beam and its elevation, degrees. The opening faces azimuth 90.
// The numbers are from Tables 1 to 3 of arXiv:2502.00181 and the geometry itself.
export const STOPS = [
  {
    name: 'The MAIA Detector',
    text: 'MAIA is a design for a detector at a 10 TeV muon collider. The name stands for Muon Accelerator Instrumented Apparatus. This tour takes it apart and rebuilds it from the center outward.',
    facts: [['Diameter', '11.8 m'], ['Length', '11.9 m']],
    size: [7.4, 6.4], at: [0, 0, 0], from: [52, 24],
  },
  {
    name: 'Vertex Detector',
    parts: ['beampipe', 'vertex'],
    text: 'This is the part closest to the collision. Its pixels are 25 µm square, small enough to tell whether a particle came from the collision or from something that decayed a few millimeters away. The beam pipe inside it is beryllium.',
    facts: [['Barrel', '4 layers, r 30 to 104 mm'], ['Disks', '4 on each side'], ['Sensors', '50 µm thick']],
    size: [0.6, 0.26], at: [0, 0, 0], from: [66, 26],
  },
  {
    name: 'Inner Tracker',
    parts: ['inner'],
    text: 'A charged particle leaves a hit in each silicon layer it crosses. The magnetic field bends its path, and the amount of bending gives its momentum.',
    facts: [['Barrel', '3 layers, r 127 to 554 mm'], ['Disks', '7 on each side'], ['Pixels', '50 µm × 1 mm']],
    size: [4.3, 1.1], at: [0, 0, 0], from: [58, 24],
  },
  {
    name: 'Outer Tracker',
    parts: ['outer'],
    text: 'This works the same way as the inner tracker, with longer pixels. The hits this far out matter most for fast particles, because their paths are almost straight.',
    facts: [['Barrel', '3 layers, r 819 to 1486 mm'], ['Disks', '4 on each side'], ['Pixels', '50 µm × 10 mm']],
    size: [4.8, 2.0], at: [0, 0, 0], from: [68, 26],
  },
  {
    name: 'Solenoid',
    parts: ['solenoid'],
    text: 'This magnet makes the field for the trackers. In MAIA it sits inside the calorimeters. The earlier design for a 3 TeV collider had it outside them.',
    facts: [['Field', '5 T'], ['Inner radius', '1.5 m'], ['Length', '4.6 m']],
    size: [5.7, 2.4], at: [0, 0, 2.65], from: [60, 22],
  },
  {
    name: 'Electromagnetic Calorimeter',
    parts: ['ecal'],
    text: 'Electrons and photons hit the tungsten plates and turn into showers of lower energy particles. Silicon sensors between the plates measure the energy of each shower.',
    facts: [['Layers', '50'], ['Tungsten', '2.2 mm per layer'], ['Cells', '5.1 mm square']],
    size: [4.2, 3.3], at: [0, 0, 0], from: [54, 26],
  },
  {
    name: 'Hadronic Calorimeter',
    parts: ['hcal'],
    text: 'Hadrons such as pions and neutrons mostly get through the first calorimeter and are stopped in this one. It has iron plates with plastic scintillator between them, which gives off light when a charged particle crosses it.',
    facts: [['Layers', '75'], ['Iron', '20 mm per layer'], ['Cells', '30 mm square']],
    size: [6.6, 5.6], at: [0, 0, 0], from: [62, 24],
  },
  {
    name: 'Muon Detector',
    parts: ['yoke'],
    text: 'Muons get through everything else, so a track this far out is probably a muon. The barrel has four layers of gas chambers with air between them. The air gaps are drawn as solid blocks here.',
    facts: [['Barrel', 'r 4.15 to 5.90 m'], ['Chambers', 'resistive plate']],
    size: [9.6, 7.6], at: [0, 0, 0], from: [50, 24],
  },
  {
    name: 'Shielding Nozzles',
    parts: ['nozzle'],
    text: 'Muons in the beam decay on their way here, and the electrons from those decays make a lot of background. These two cones absorb most of it. Each is solid tungsten with a sleeve of borated polyethylene and a thin tungsten layer outside.',
    facts: [['Start', '6 cm from the collision'], ['Angle', '10° from the beam']],
    size: [6, 1.9], at: [0, 0, 4.7], from: [60, 24],
    alone: true, // the rest goes dim, and it is built slowly
  },
  {
    name: 'All the Parts',
    text: 'The calorimeters, the muon detector and the nozzles are pulled outwards here so that you can see between them. The trackers and the solenoid are in the middle.',
    facts: [],
    all: true,
    size: [9.8, 7.8], at: [0, 0, 0], from: [58, 27],
  },
  {
    name: 'A Collision',
    text: 'This is one of the example events. The curved lines are charged particles and the small blocks are energy measured in the calorimeters. The pale specks that fade are background from the beams. You can step through the other events after the tour.',
    facts: [],
    event: true,
    size: [6.4, 5.4], at: [0, 0, 0], from: [54, 25],
  },
  {
    // The numbers are 865 fb and 3.25 fb from arXiv:2508.06239, for 10 inverse attobarns.
    name: 'Why Collide Muons',
    text: 'A muon is a fundamental particle, so all of its energy goes into the collision, while a proton shares its energy among the quarks and gluons inside it. It is also 207 times heavier than an electron and radiates far less in a ring. So one ring can reach 10 TeV. At that energy W bosons given off by the muons often fuse into a Higgs boson, and sometimes into two. The pairs show how the Higgs boson interacts with itself. That could tell us why there is a Higgs field at all, and how particles got their mass in the early universe.',
    facts: [['Higgs bosons', 'almost 9 million'], ['Pairs of them', 'about 30,000'], ['Time', 'about 5 years']],
    event: true,
    size: [6.4, 5.4], at: [0, 0, 0], from: [54, 25],
  },
];

/** Long enough to read, then a little to look, s. */
const seconds = ({ text }) => Math.round(5 + 0.27 * text.split(' ').length);
for (const s of STOPS) s.time = seconds(s);

const CLOSE = 2.6; // the last seconds of a stop, when the pieces come together
const RADIUS = 0.85; // half the width of the model in a headset, m
export const UNDER = 0.305; // how far its middle is below the eyes there, m
export const STAND = { stand: [2.3, 0, 1.0], look: [0, 0, 0] };

const clamp = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };

export class Tour {
  on = false;
  playing = false;
  i = 0;
  t = 0;

  /** `calm`: no movement, only the steps between. */
  constructor(app, calm) {
    this.app = app;
    this.calm = calm;
    this.arrive = Object.fromEntries(STOPS.flatMap((s, i) => (s.parts ?? []).map((p) => [p, i])));
    this.now = app.groups.map(() => [0, 1]); // apart, lit
    this.from = this.now;
    this.next = this.now.map(() => [0, 0]);
    this.world = { t: 1, p: [new Vector3(), new Vector3()], q: [new Quaternion(), new Quaternion()], s: [new Vector3(), new Vector3()], m: new Matrix4() };
  }

  get stop() { return STOPS[this.i]; }

  start() {
    const { app } = this;
    if (this.on) return;
    app.inside.leave(true);
    app.run.end();
    app.options.toggle(false);
    if (app.opening) app.setCut(90);
    app.leaveAxis();
    this.saved = { cut: app.cut, event: app.showEvent, spin: app.orbit.autoRotate, speed: app.orbit.autoRotateSpeed, scale: app.scaleName };
    this.on = true;
    this.i = 0;
    this.jump = true;
    this.now = app.groups.map((_, i) => [0, app.sees(i) ? 1 : 0]);
    app.setCut(90);
    app.showEvent = false;
    app.showCurrent();
    app.touring(true);
    this.go(0);
  }

  /** Leave everything as it was before the tour. */
  end() {
    const { app, saved } = this;
    if (!this.on) return;
    this.on = this.playing = false;
    app.groups.forEach((_, i) => app.detector.setVisible(i, app.sees(i)));
    app.shadow.stale = true;
    app.showEvent = saved.event;
    app.setCut(saved.cut);
    app.showCurrent();
    app.orbit.autoRotateSpeed = saved.speed;
    app.orbit.autoRotate = saved.spin && !this.calm;
    app.touring(false);
  }

  play(on = !this.playing) {
    if (!this.on || on === this.playing) return;
    this.playing = on;
    if (on) this.look(); // someone may have moved the camera meanwhile
    this.app.orbit.autoRotate = on && !this.calm;
    this.app.changed();
  }

  /** To stop `i`; past the last one the tour is over. */
  go(i) {
    const { app } = this;
    if (i >= STOPS.length) { this.end(); return; }
    this.i = Math.max(0, i);
    this.t = 0;
    this.from = this.now.map((v) => [...v]);
    this.playing = true;
    const { event } = this.stop;
    if (app.showEvent !== !!event) { app.showEvent = !!event; app.showCurrent(); }
    app.orbit.autoRotate = !this.calm;
    app.orbit.autoRotateSpeed = 0.35;
    app.changed(); // the words first: the view makes room for them
    app.makeRoom();
    this.look();
    this.pose(0);
  }

  /** Bring the stop into view: move the camera, or in a headset the detector. */
  look() {
    const { app, world: w } = this;
    const { size, at, from } = this.stop;
    if (!app.renderer.xr.isPresenting) { app.fly(size, at, from, this.calm ? 0 : 2.4, this.stop.event ? app.fitting() : 0); return; }
    if (this.stop.event && app.scaleName === 'life') { // now at its real size
      w.t = 1;
      this.jump = true;
      app.studio.setPit(true);
      app.place('life');
      return;
    }
    // Never shrink or grow the detector around someone standing inside it.
    if (this.jump) {
      app.standAt(STAND);
      this.height = app.head.y - UNDER; // once: it does not go up and down with the user
    }
    app.studio.setPit(false);
    const s = RADIUS / Math.max(size[0], size[1]);
    app.world.matrix.decompose(w.p[0], w.q[0], w.s[0]);
    w.p[1].set(-at[0] * s, this.height - at[1] * s, -at[2] * s);
    w.q[1].identity();
    w.s[1].setScalar(s);
    w.t = this.calm || this.jump ? 1 : 0;
    if (w.t) app.moveWorld(w.m.compose(w.p[1], w.q[1], w.s[1]));
    if (this.jump) app.placePanel();
    this.jump = false;
  }

  step(dt) {
    if (!this.on) return;
    const w = this.world;
    if (w.t < 1) {
      w.t = Math.min(1, w.t + dt / 2.4);
      const k = smooth(w.t);
      const s = w.s[0].x * (w.s[1].x / w.s[0].x) ** k; // even steps in size look even
      _p.lerpVectors(w.p[0], w.p[1], k);
      _q.slerpQuaternions(w.q[0], w.q[1], k);
      this.app.moveWorld(w.m.compose(_p, _q, _s.setScalar(s)));
    }
    if (!this.playing) return;
    this.t += dt;
    if (this.t >= this.stop.time) this.go(this.i + 1);
    else this.pose(dt);
  }

  /** Where every part should be now. */
  pose(dt) {
    const { app, t, i, stop } = this;
    const ease = this.calm ? (x) => (x >= 0.5 ? 1 : 0) : smooth;
    const left = stop.time - t;
    const closing = 1 - ease((CLOSE - left) / (CLOSE - 0.5));
    const mix = this.calm ? 1 : smooth(t / 1.1);
    // For a part shown alone: the light on it, and its layers going home.
    const spot = this.calm ? (left > 0.3 ? 1 : 0) : Math.min(smooth(t / 1.4), smooth(left / 1.4));
    const slow = this.calm ? (t > stop.time / 2 ? 0 : 1) : 1 - Math.min(1, Math.max(0, (t - 2.6) / (stop.time - 5)));
    let moved = false;
    app.groups.forEach(({ id }, g) => {
      const at = this.arrive[id];
      let apart = 0;
      let lit = 1;
      if (i === 0) {
        apart = ease((CLOSE + 0.4 - left) / 2.4);
        if (at !== 1) lit = 1 - ease((1.7 - left) / 1.6);
      } else if (stop.all) {
        apart = at >= 5 ? ease(t / 3) * closing : 0;
      } else if (at === i) {
        apart = stop.alone ? slow : closing;
        if (i > 1) lit = this.calm ? 1 : smooth(t / 1.6);
        if (stop.alone) lit *= 1 + 0.7 * spot;
      } else if (stop.alone && at < i) {
        lit = 1 - 0.85 * spot;
      } else if (at > i) {
        apart = 1;
        lit = 0;
      }
      const v = this.now[g];
      v[0] = this.from[g][0] + (apart - this.from[g][0]) * mix;
      v[1] = this.from[g][1] + (lit - this.from[g][1]) * mix;
      if (at === i && i > 1 && this.from[g][1] === 0) v[0] = apart; // it comes from outside, already in pieces
      moved = app.detector.setPart(g, v[0], v[1] < 0.004 ? 0 : v[1]) || moved;
    });
    // The shadows follow; in a headset every third frame is enough.
    this.owed ||= moved;
    this.skip = (this.skip ?? 0) + 1;
    if (this.owed && (!app.renderer.xr.isPresenting || !moved || this.skip % 3 === 0)) { app.shadow.stale = true; this.owed = false; }
    app.tourScene(stop.event || (i === 0 && left > CLOSE + 1.8) ? 1 : 0, dt, this.calm);
  }
}

const _p = new Vector3();
const _q = new Quaternion();
const _s = new Vector3();
