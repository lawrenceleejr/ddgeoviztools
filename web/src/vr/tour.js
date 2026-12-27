// Explore MAIA: a timed tour. The detector bursts open, then is put together
// again from the inside out, one system at a time, around the collision point.
//
// On a screen the camera moves. In a headset nobody is moved: the detector
// changes size in front of you, and what you stand on stays where it is.
import { Matrix4, Quaternion, Vector3 } from 'three';

// `parts` arrive at a stop. `size` is half the width and height to fit in view
// and `at` the point in the middle, m; `from` the camera's azimuth from the
// beam and its elevation, degrees. The opening faces azimuth 90.
export const STOPS = [
  {
    name: 'The MAIA detector',
    head: 'Built around a single point.',
    text: 'Eleven metres of silicon, tungsten and steel surround the place where muons collide. Here it comes apart, and goes back together from the inside out.',
    facts: [['Diameter', '11.8 m'], ['Length', '11.9 m']],
    size: [7.4, 6.4], at: [0, 0, 0], from: [52, 24],
  },
  {
    name: 'Beam pipe and vertex detector',
    parts: ['beampipe', 'vertex'],
    head: 'Three centimetres from the collision.',
    text: 'A beryllium pipe one millimetre thick, then five barrel layers and four pairs of disks of 50 µm silicon, close enough to see where each particle was born.',
    facts: [['Beam pipe', 'Ø 48 mm'], ['Layers', 'r 30 to 102 mm'], ['Disks', '4 pairs, to 284 mm']],
    size: [0.6, 0.26], at: [0, 0, 0], from: [66, 26],
  },
  {
    name: 'Inner tracker',
    parts: ['inner'],
    head: 'Three shells, fourteen disks.',
    text: 'Silicon modules on carbon-fibre shells measure the curve of every charged track in the 5 T field. The disks carry that coverage forward, toward the beam.',
    facts: [['Layers', 'r 127, 340, 554 mm'], ['Disks', '7 pairs, to 2.19 m']],
    size: [4.3, 1.1], at: [0, 0, 0], from: [58, 24],
  },
  {
    name: 'Outer tracker',
    parts: ['outer'],
    head: 'The last measurement before the magnet.',
    text: 'Three cylinders of silicon strips, up to three metres across, and four pairs of disks. Together with the inner tracker they fix the path of each particle.',
    facts: [['Layers', 'r 819, 1153, 1486 mm'], ['Disks', '4 pairs, to 2.19 m']],
    size: [4.8, 2.0], at: [0, 0, 0], from: [68, 26],
  },
  {
    name: 'Solenoid',
    parts: ['solenoid'],
    head: 'Five tesla.',
    text: 'A superconducting coil more than three metres across bends every charged particle inside it. The trackers sit in its bore; the calorimeters close around it.',
    facts: [['Field', '5 T'], ['Bore', 'Ø 3.0 m'], ['Length', '4.6 m']],
    size: [5.7, 2.4], at: [0, 0, 2.65], from: [60, 22],
  },
  {
    name: 'Electromagnetic calorimeter',
    parts: ['ecal'],
    head: 'Fifty layers of tungsten and silicon.',
    text: 'Twelve staves close around the solenoid. Each is a sandwich of 2.2 mm tungsten plates and silicon pads that stops electrons and photons and measures their energy.',
    facts: [['Barrel', 'r 1.86 to 2.12 m'], ['Staves', '12'], ['Layers', '50']],
    size: [4.2, 3.3], at: [0, 0, 0], from: [54, 26],
  },
  {
    name: 'Hadronic calorimeter',
    parts: ['hcal'],
    head: 'Seventy-five layers of steel.',
    text: 'Two metres of steel absorber interleaved with gas detectors. Hadrons that pass the ECal shower here, and their energy is summed layer by layer.',
    facts: [['Barrel', 'r 2.13 to 4.11 m'], ['Staves', '12'], ['Layers', '75']],
    size: [6.6, 5.6], at: [0, 0, 0], from: [62, 24],
  },
  {
    name: 'Return yoke',
    parts: ['yoke'],
    head: 'The iron that closes the field.',
    text: 'Thick steel plates return the solenoid’s flux. Detectors between them catch the muons, almost the only particles that get this far.',
    facts: [['Barrel', 'r 4.15 to 5.90 m'], ['Plates', '436 mm of steel'], ['Ends', '|z| 4.83 to 5.96 m']],
    size: [8.6, 7.6], at: [0, 0, 0], from: [50, 24],
  },
  {
    name: 'Nozzles',
    parts: ['nozzle'],
    head: 'Two tungsten cones against the noise.',
    text: 'Muons decay in flight, and their electrons flood the forward region. Tungsten nozzles clad in borated polyethylene absorb that background before it reaches the silicon.',
    facts: [['Extent', '|z| 0.06 to 5.95 m'], ['Outer radius', '0.55 m']],
    size: [8.2, 4.6], at: [0, 0, 0], from: [74, 28],
  },
  {
    name: 'MAIA',
    head: 'Every system, in its place.',
    text: 'The trackers follow each particle, the calorimeters stop it, and the iron catches what is left.',
    facts: [],
    all: true,
    size: [8.8, 7.8], at: [0, 0, 0], from: [58, 27],
  },
  {
    name: 'A collision',
    head: 'All of it, for this.',
    text: 'Tracks curl through the silicon and showers stop in the calorimeters. From marks like these, physicists work back to what happened at the centre.',
    facts: [],
    event: true,
    size: [6.4, 5.4], at: [0, 0, 0], from: [54, 25],
  },
];

/** Long enough to read, then a little to look, s. */
const seconds = ({ head, text }) => Math.round(5 + 0.27 * `${head} ${text}`.split(' ').length);
for (const s of STOPS) s.time = seconds(s);

const CLOSE = 2.6; // the last seconds of a stop, when the pieces come together
const HAND = { height: 1.25, radius: 0.85 }; // in a headset: centre of the model, and half its width, m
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
    app.options.toggle(false);
    this.saved = { cut: app.cut, event: app.showEvent, spin: app.orbit.autoRotate, speed: app.orbit.autoRotateSpeed, scale: app.scaleName };
    this.on = true;
    this.i = 0;
    this.jump = true;
    this.now = app.groups.map((_, i) => [0, app.shown[i] ? 1 : 0]);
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
    app.groups.forEach((_, i) => app.detector.setVisible(i, app.shown[i]));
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
    if (this.stop.event && app.scaleName === 'life') { // the real size, at last
      w.t = 1;
      this.jump = true;
      app.studio.setPit(true);
      app.place('life');
      return;
    }
    // Never shrink or grow the detector around someone standing inside it.
    if (this.jump) app.standAt(STAND);
    app.studio.setPit(false);
    const s = HAND.radius / Math.max(size[0], size[1]);
    app.world.matrix.decompose(w.p[0], w.q[0], w.s[0]);
    w.p[1].set(-at[0] * s, HAND.height - at[1] * s, -at[2] * s);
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
        apart = closing;
        if (i > 1) lit = this.calm ? 1 : smooth(t / 1.6);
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
