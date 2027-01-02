// What the user cannot walk through: the detector as it is shown now, the magnets and the floor.
// The mesh has 87 000 triangles. Here each part is the few (r, z) outlines that they were made of,
// so that the distance to all of it takes microseconds.
import { Matrix4, Vector3 } from 'three';
import { radius, piers, FLOOR } from './lattice.js';
import magnets from './lattice.json';

const TAU = 2 * Math.PI;
const MIND = 0.26; // m, what is further away than this does not matter
const BODY = 0.25; // m, kept free around someone who walks with the stick
const HEAD = 0.15; // ... and around the head, when they lean or take a step of their own: an eye sees nothing within 10 cm
const OVER = 0.65; // m, they step over what is lower: the nozzles and the magnets, at the height of the floor
const STEP = 0.05; // m, looked at one by one, so that nobody gets through a thin layer
const JUMP = 0.5; // m in a frame: the headset has found itself elsewhere

const box = (r0, r1, z0, z1) => [[r0, z0], [r1, z0], [r1, z1], [r0, z1]];
const both = (list) => list.flatMap((p) => [[p, 1], [p, -1]]);
const mid = (list) => list.map((p) => [p, 0]);
const disks = (r0, r1, zs) => zs.map((z) => box(Array.isArray(r0) ? r0[zs.indexOf(z)] : r0, r1, z - 0.002, z + 0.002));

// Of each part: outlines at the +z end, which are at the other end, too, and in the middle. m.
// A barrel with twelve flat sides is measured to the middle of a side.
const SHAPES = {
  beampipe: mid([box(0.022, 0.025, -0.06, 0.06)]),
  nozzle: both([[[0, 0.06], [0.027, 0.06], [0.178, 1], [0.55, 5.95], [0, 5.95]]]),
  vertex: [...both([box(0.025, 0.115, 0.066, 0.285)]), ...mid([box(0.03, 0.033, -0.065, 0.065), box(0.051, 0.054, -0.065, 0.065), box(0.074, 0.077, -0.065, 0.065), box(0.101, 0.104, -0.065, 0.065)])],
  inner: [
    ...both([
      ...disks([0.127, 0.095, 0.147, 0.19, 0.213, 0.237, 0.265, 0.284], 0.555, [0.5025, 0.5145, 0.8185, 1.0835, 1.3875, 1.6515, 1.9565, 2.1805]),
      box(0.533, 0.537, 0.502, 0.714), box(0.536, 0.57, 0.711, 0.715), box(0.112, 0.117, 0.065, 0.495),
      [[0.086, 0.499], [0.117, 0.495], [0.117, 0.5], [0.09, 0.5], [0.179, 1], [0.29, 2.306], [0.286, 2.306], [0.175, 1]],
    ]),
    ...mid([box(0.115, 0.134, -0.5, 0.5), box(0.338, 0.347, -0.482, 0.482), box(0.552, 0.575, -2.306, 2.306)]),
  ],
  outer: [
    ...both([...disks([0.809, 0.58, 0.58, 0.58, 0.58], 1.5, [1.285, 1.3205, 1.6075, 1.8935, 2.1805])]),
    ...mid([box(0.815, 0.831, -1.264, 1.264), box(1.149, 1.164, -1.264, 1.264), box(1.475, 1.495, -1.264, 1.264)]),
  ],
  solenoid: mid([box(1.5, 1.857, -2.307, 2.307)]),
  ecal: [...both([box(0.31, 2.125, 2.307, 2.575)]), ...mid([box(1.857, 2.125, -2.307, 2.307)])],
  hcal: [...both([[[0.338, 2.576], [4.114, 2.576], [4.114, 4.537], [0.45, 4.537]]]), ...mid([box(2.126, 4.088, -2.574, 2.574)])],
  yoke: [...both([[[0.47, 4.826], [5.896, 4.826], [5.896, 5.962], [0.567, 5.962]]]), ...mid([box(4.15, 5.46, -4.6, 4.6)])],
};
const FLAT = { ecal: true, hcal: true, yoke: true }; // their barrels

/** Signed distance from (x, y) to a closed outline, which is negative inside. */
function outline(pts, x, y) {
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[j];
    const ex = bx - ax;
    const ey = by - ay;
    const t = Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
    d = Math.min(d, Math.hypot(x - ax - t * ex, y - ay - t * ey));
    if (ay > y !== by > y && x < ax + ((y - ay) / ey) * ex) inside = !inside;
  }
  return inside ? -d : d;
}

/** With its bounds, so that most of them are done with at a glance. */
function shape(pts, end = 0, flat = false) {
  const [x, y] = [0, 1].map((k) => pts.map((p) => p[k]));
  return { pts, end, flat, x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) };
}

/** The distance, if it is less than `d`. */
function nearer(d, s, x, y) {
  return Math.max(s.x0 - x, x - s.x1, s.y0 - y, y - s.y1) >= d ? d : Math.min(d, outline(s.pts, x, y));
}

const cuboid = (x, y, z) => Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(0, Math.max(x, y, z));

export class Solid {
  constructor(app) {
    this.app = app;
    this.shapes = app.groups.map(({ id }) => SHAPES[id].map(([pts, end]) => shape(pts, end, !end && FLAT[id])));
    this.nozzle = app.groups.findIndex(({ id }) => id === 'nozzle');
    this.magnets = [box(0, 0.07, 5.97, magnets.at(-1).z[1] + 6), ...magnets.map(({ z: [a, b], beam }) => box(0, radius(beam) + 0.035, a + 0.06, b - 0.06))].map((p) => shape(p));
    this.piers = magnets.flatMap((m) => piers(m));
  }

  /** Distance from a point in the detector's own coordinates to what there is of it, m, or `d` if it is no less. */
  detector(x, y, z, d = Infinity) {
    const { uShow, uApart, uCut } = this.app.detector.uniforms;
    const r = Math.hypot(x, y);
    const phi = (Math.atan2(y, x) + TAU) % TAU;
    const cut = (uCut.value.y / this.app.detector.info.sectors) * TAU;
    const gone = phi < cut; // in the part that was taken out
    const side = r * Math.cos((phi % (TAU / 12)) - TAU / 24);
    // To the two faces of the cut: how far out along each, and how far off it.
    const faces = cut > 0 && cut < TAU ? [phi, phi - cut].map((a) => [r * Math.cos(a), r * Math.abs(Math.sin(a)), Math.cos(a) > 0]) : [];
    this.shapes.forEach((list, i) => {
      if (!uShow.value[i] || uApart.value[i] > 0.01) return; // the tour takes some apart
      for (const s of list) {
        const at = s.end * z || z;
        if (i === this.nozzle || !gone) {
          let e = nearer(d, s, s.flat ? side : r, at);
          // From inside, the face may be the nearest way out.
          if (e < 0 && i !== this.nozzle) for (const [, off, on] of faces) if (on) e = Math.max(e, -off);
          d = Math.min(d, e);
        } else {
          for (const [out, off] of faces) {
            if (off >= d) continue;
            const e = nearer(d, s, s.flat ? out * Math.cos(TAU / 24) : out, at);
            if (e < d) d = Math.min(d, Math.hypot(off, Math.max(0, e)));
          }
        }
      }
    });
    return d;
  }

  lattice(x, y, z, d) {
    const r = Math.hypot(x, y);
    const at = Math.abs(z);
    for (const m of this.magnets) d = nearer(d, m, r, at);
    if (y < 1) for (const { z: on, top, half: [w, l] } of this.piers) d = Math.min(d, cuboid(Math.abs(x) - w, Math.max(y - top, FLOOR - y), Math.abs(at - on) - l));
    return d;
  }

  /** The floor is open around the detector, where that reaches through it. `q` is `p` in the detector's coordinates. */
  ground(p, q, scale) {
    const { floor, pit } = this.app.studio;
    const up = p.y - floor.position.y;
    const level = q.y - up / scale; // of the floor, in the detector
    const half = 5.93 * 5.93 - level * level;
    if (!pit || half <= 0) return up;
    const edge = -scale * Math.max(Math.abs(q.x) - Math.sqrt(half) - 0.1, Math.abs(q.z) - 6.07);
    if (edge <= 0) return up > 0 ? up : Math.max(up, edge);
    return up > 0 ? Math.hypot(up, edge) : edge;
  }

  /** Distance from a point in the hall to the nearest thing, m, up to MIND. */
  far(p) {
    const q = _q.copy(p).applyMatrix4(this.back);
    const { app, scale } = this;
    let d = this.detector(q.x, q.y, q.z, MIND / scale);
    if (app.lattice.visible) d = this.lattice(q.x, q.y, q.z, d);
    d *= scale;
    if (app.studio.visible) d = Math.min(d, this.ground(p, q, scale));
    return d;
  }

  /** Whether there is anything to run into. */
  ready() {
    const { app } = this;
    if (app.inside.immerse.on || app.ride?.on) return false;
    this.back.copy(app.world.matrix).invert();
    this.scale = app.world.matrix.getMaxScaleOnAxis();
    return true;
  }

  back = new Matrix4();

  lost = false;

  /** Whether the head is inside of something, as the detector was closed around it. Then one is free to
   *  leave, through the gaps between its parts, too, until there is room again. `d` is how far all is from it. */
  astray(d) {
    if (d <= 0) this.lost = true; else if (d >= 0.9 * BODY) this.lost = false;
    return this.lost;
  }

  /** Move points that hang together, `at`, by (x, z), and along whatever is in the way. Returns how
   *  far they get. None comes nearer to anything than `room`, or than it is already. The first is the head. */
  slide(at, x, z, room) {
    const gone = new Vector3();
    const keep = at.map((p) => this.far(p));
    const lost = this.astray(keep[0]);
    const counts = keep.map((d, i) => (i ? d > 0.8 * BODY : !lost)); // below the head, only what stands clear
    const list = at.filter((_, i) => counts[i]);
    const free = keep.filter((_, i) => counts[i]).map((d) => Math.min(d, room));
    const n = Math.ceil(Math.hypot(x, z) / STEP);
    for (let k = 0; k < n; k++) {
      const to = _to.copy(gone);
      to.x += x / n;
      to.z += z / n;
      for (let i = 0; i < 6; i++) {
        // The one that lacks the most room decides which way to give.
        let least = 0;
        let who = -1;
        list.forEach((p, j) => { const lack = free[j] - this.far(_p.copy(p).add(to)); if (lack > least) { least = lack; who = j; } });
        if (who < 0) { gone.copy(to); break; }
        const p = _p.copy(list[who]).add(to);
        const e = 1e-3;
        const gx = (this.far(_e.copy(p).setX(p.x + e)) - this.far(_e.copy(p).setX(p.x - e))) / (2 * e);
        const gz = (this.far(_e.copy(p).setZ(p.z + e)) - this.far(_e.copy(p).setZ(p.z - e))) / (2 * e);
        const g = Math.hypot(gx, gz);
        if (g < 0.1) break; // it is above or below
        const by = Math.min(STEP, (least + 1e-4) / g) / g;
        to.x += gx * by;
        to.z += gz * by;
      }
    }
    return gone;
  }

  /** How far someone gets who walks by (x, z) with the stick. */
  walk(x, z) {
    if (!this.ready()) return _gone.set(x, 0, z);
    const { app } = this;
    const head = app.head.clone().applyMatrix4(app.rig.matrixWorld);
    const at = [head];
    const low = app.rig.position.y + OVER + BODY;
    const n = Math.ceil((head.y - low) / 0.35);
    for (let i = 1; i <= n; i++) at.push(head.clone().setY(head.y + ((low - head.y) * i) / n));
    return this.slide(at, x, z, BODY);
  }

  /** ... and who goes up or down by `y`. */
  rise(y) {
    if (!this.ready()) return y;
    const p = this.app.head.clone().applyMatrix4(this.app.rig.matrixWorld);
    const now = this.far(p);
    if (this.astray(now)) return y;
    const free = Math.min(now, BODY);
    const n = Math.ceil(Math.abs(y) / STEP);
    for (let k = 1; k <= n; k++) if (this.far(_p.copy(p).setY(p.y + (y * k) / n)) < free) return (y * (k - 1)) / n;
    return y;
  }

  was = new Vector3(); // the head, after the last frame
  rig = new Matrix4();
  world = new Matrix4();

  /** Nobody can be held back from a step of their own. Instead the hall goes along with them, so that
   *  the head stays outside. Only at life size: over a model one can bend down as one likes. */
  lean() {
    const { app, was } = this;
    const same = this.rig.equals(app.rig.matrixWorld) && this.world.equals(app.world.matrix);
    if (!same || app.roomy || app.tour.on || app.world.matrix.getMaxScaleOnAxis() < 0.5 || !this.ready()) return;
    const p = app.head.clone().applyMatrix4(app.rig.matrixWorld);
    const [x, z] = [p.x - was.x, p.z - was.z];
    const far = Math.hypot(x, z);
    if (far < 1e-5 || far > JUMP) return;
    const { x: gx, z: gz } = this.slide([was.clone().setY(p.y)], x, z, HEAD);
    if (Math.hypot(gx - x, gz - z) < 1e-6) return;
    app.rig.position.x += gx - x;
    app.rig.position.z += gz - z;
    app.rig.updateMatrixWorld();
  }

  /** At the end of a frame. */
  note() {
    const { app } = this;
    this.rig.copy(app.rig.matrixWorld);
    this.world.copy(app.world.matrix);
    this.was.copy(app.head).applyMatrix4(app.rig.matrixWorld);
  }
}

const _p = new Vector3();
const _q = new Vector3();
const _e = new Vector3();
const _to = new Vector3();
const _gone = new Vector3();
