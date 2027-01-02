// The menu and the histogram are never inside of the detector or behind it, as far as it is shown.
// Whoever could not see one whole gets it nearer, and smaller by as much, so that it looks the same
// to the eye; or, where there is no room in front of them, to the side.
import { Object3D, Quaternion, Vector3 } from 'three';

const CELL = 0.15; // m, looked at one by one, as large as this at most
const REACH = 2.5; // m, a menu further away was left behind: it only has to be outside
const ENOUGH = 0.55; // m, near enough to read and far enough for the eyes
const LEAST = 0.3; // m
const SPARE = 0.92; // of the way that is free
const ASIDE = 0.25; // rad, from one try to the next
const APART = 0.8; // rad, between the two, if one goes to the side
const GLIDE = 0.35; // s
const AGAIN = 0.5; // s, until the next try if there was no room
const EACH = 5; // cells in a frame

const smooth = (t) => t * t * (3 - 2 * t);

export class Clear {
  constructor(app) {
    this.app = app;
    this.list = app.menus.map((panel) => {
      const [x0, x1, y0, y1] = panel.extent;
      const [n, m] = [Math.ceil((x1 - x0) / CELL), Math.ceil((y1 - y0) / CELL)];
      const [w, h] = [(x1 - x0) / n, (y1 - y0) / m];
      return {
        panel, round: Math.max(w, h) / 2, next: 0, wait: 0, t: 1, far: 1, size: 1,
        cells: Array.from({ length: n * m }, (_, i) => new Vector3(x0 + w * ((i % n) + 0.5), y0 + h * (Math.floor(i / n) + 0.5), 0)),
        from: new Object3D(), to: new Object3D(),
      };
    });
  }

  eye() { return _eye.copy(this.app.head).applyMatrix4(this.app.rig.matrixWorld); }

  /** How much of the way from the eye to this cell is free, 0..1. A cone, as wide as the cell where it gets there. */
  way(it, cell, at, eye) {
    const { solid } = this.app;
    _to.copy(cell).multiply(at.scale).applyQuaternion(at.quaternion).add(at.position);
    const far = _to.distanceTo(eye);
    const k = (it.round * at.scale.x) / far;
    _to.sub(eye).divideScalar(far);
    for (let t = Math.min(0.05, far); ;) {
      const room = solid.far(_p.copy(_to).multiplyScalar(t).add(eye)) - k * t;
      if (room < 0) return t / far;
      if (t === far) return 1;
      t = Math.min(far, t + Math.max(0.01, room / (1 + k)));
    }
  }

  /** Where it can be seen, in the direction in which it is, or near that. False if there is no such place. */
  find(it, eye) {
    const { panel, to } = it;
    const other = this.list.find((o) => o !== it).panel;
    const yaw = (p) => Math.atan2(eye.x - p.x, eye.z - p.z);
    const [now, its] = [yaw(panel.position), yaw(other.position)];
    const up = panel.position.y - eye.y;
    const flat = Math.hypot(panel.position.x - eye.x, panel.position.z - eye.z);
    const [out, high] = [(it.far * flat) / Math.hypot(flat, up), (it.far * up) / Math.hypot(flat, up)];
    const enough = Math.min(ENOUGH, 0.85 * it.far);
    let best = LEAST;
    let turn = null;
    const pose = (a, share) => {
      to.position.set(eye.x - Math.sin(now + a) * out * share, eye.y + high * share, eye.z - Math.cos(now + a) * out * share);
      to.scale.setScalar(it.size * share);
      to.lookAt(eye);
    };
    for (let i = 0; i <= 24 && best < enough; i++) {
      const a = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * ASIDE;
      const off = now + a - its;
      if (i && other.visible && Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < APART) continue;
      pose(a, 1);
      let free = 1;
      for (const cell of it.cells) {
        free = Math.min(free, this.way(it, cell, to, eye));
        if (free * it.far * SPARE <= best) break; // no better than another one
      }
      const share = free < 1 ? free * SPARE : 1;
      if (share * it.far > best) { best = share * it.far; turn = [a, share]; }
    }
    if (turn) pose(...turn);
    return !!turn;
  }

  /** It was put somewhere, by the page or by a hand. That is how large and how far it is, if nothing is in the way. */
  put(panel) {
    const it = this.list.find((o) => o.panel === panel);
    it.far = Math.min(REACH, panel.position.distanceTo(this.eye()));
    it.size = panel.scale.x;
    it.t = 1;
    it.wait = 0;
    return it;
  }

  /** ... by the page: then it is in a good place at once. */
  place(panel) {
    const it = this.put(panel);
    const eye = this.eye();
    if (!this.ready(eye) || it.cells.every((c) => this.way(it, c, panel, eye) === 1) || !this.find(it, eye)) return;
    this.pose(panel, it.to, it.to, 1);
  }

  /** Not with the head in the detector, where nothing can be seen anyway. */
  ready(eye) { return this.app.solid.ready() && this.app.solid.far(eye) > 0.02; }

  pose(panel, from, to, k) {
    panel.position.lerpVectors(from.position, to.position, k);
    panel.scale.lerpVectors(from.scale, to.scale, k);
    panel.quaternion.copy(_turn.slerpQuaternions(from.quaternion, to.quaternion, k));
    panel.updateMatrixWorld();
  }

  /** In every frame: a few of its cells, as the user, the detector and the cut all move. */
  step(dt) {
    const eye = this.eye();
    let ready = null;
    for (const it of this.list) {
      const { panel } = it;
      it.wait -= dt;
      if (!panel.visible || this.app.input.hands.some((h) => h.menu && h.what === panel)) { it.t = 1; continue; }
      if (it.t < 1) {
        it.t = Math.min(1, it.t + dt / GLIDE);
        this.pose(panel, it.from, it.to, smooth(it.t));
        continue;
      }
      if (it.wait > 0 || !(ready ??= this.ready(eye))) continue;
      const left = panel.position.distanceTo(eye) > REACH + 0.1;
      let hidden = false;
      for (let i = 0; i < EACH && !hidden; i++) {
        const cell = it.cells[it.next];
        it.next = (it.next + 7) % it.cells.length;
        hidden = left ? this.app.solid.far(panel.localToWorld(_p.copy(cell))) < it.round * panel.scale.x : this.way(it, cell, panel, eye) < 1;
      }
      if (!hidden) continue;
      it.wait = AGAIN;
      if (!this.find(it, eye)) continue;
      for (const k of ['position', 'quaternion', 'scale']) it.from[k].copy(panel[k]);
      it.t = 0;
    }
  }
}

const _eye = new Vector3();
const _to = new Vector3();
const _p = new Vector3();
const _turn = new Quaternion();
