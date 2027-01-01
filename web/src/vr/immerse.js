// The collision itself, for a headset. There is no camera to push through anything, so
// the hall goes dark and comes back as the void, with the diagram in front of the user.
// It can be held, turned and scaled as the detector can. Over passthrough it hangs in
// the user's own room.
import { BackSide, Mesh, MeshBasicMaterial, PerspectiveCamera, Quaternion, SphereGeometry, Vector3 } from 'three';

const AHEAD = 1.7; // m from the eyes to the middle of the diagram
const SIZE = 0.52; // its scale: about 1.2 m from end to end
const DARK = 0.28; // s to go dark, and again to see
const SIDE = Math.PI / 2 - 0.5; // seen from beside the beams, a little from the front
const UP = new Vector3(0, 1, 0);

export class Immerse {
  on = false;
  going = null; // to the other side, or back

  constructor(app, inside) {
    this.app = app;
    this.inside = inside;
    this.eye = new PerspectiveCamera(60, 1, 0.05, 100); // where the names are laid out from
    // Around the head, so that both eyes go dark together.
    this.veil = new Mesh(new SphereGeometry(0.3, 16, 12), new MeshBasicMaterial({ color: 0x000000, side: BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
    this.veil.renderOrder = 9;
    this.veil.visible = false;
    this.veil.frustumCulled = false;
    app.rig.add(this.veil);
  }

  toggle(on = !(this.going ? this.going.into : this.on)) {
    const { app } = this;
    if (on === (this.going ? this.going.into : this.on) || (on && (!app.events.length || (app.run.on && !app.run.view)))) return;
    if (on && app.tour.on) app.tour.end();
    if (on) app.run.play(false);
    if (on && app.music.playing) app.music.foley?.thud();
    // In a room of one's own there is nothing to go dark.
    if (app.roomy || app.calm.matches) { this.cross(on); this.going = null; } else this.going = { into: on, t: this.going ? DARK - Math.min(DARK, this.going.t) : 0, crossed: false };
  }

  /** At once, for the end of a session or the start of a tour. */
  leave() {
    if (this.on) this.cross(false);
    this.going = null;
    this.veil.visible = false;
  }

  cross(on) {
    if (on === this.on) return;
    const { app, inside } = this;
    const { quanta } = inside;
    this.on = inside.on = on;
    app.input.grabbing = -1; // a hand that holds on takes hold of the other thing
    (on ? inside.scene : app.scene).add(app.rig, app.panel, app.run.chart);
    quanta.dome.visible = !on || !app.roomy;
    quanta.names.setFlat(!on);
    quanta.matrixAutoUpdate = !on;
    if (on) {
      this.stood = [app.rig.position.clone(), app.rig.rotation.y];
      this.seen = 0;
      this.place();
      inside.show();
      app.changed();
    } else {
      quanta.matrix.identity();
      app.rig.position.copy(this.stood[0]);
      app.rig.rotation.y = this.stood[1];
      app.rig.updateMatrixWorld();
      app.showCurrent();
    }
    if (app.panel.visible) app.placePanel();
  }

  /** The diagram in front of the user, whichever way they look. */
  place() {
    const { app } = this;
    const head = _v.copy(app.head).applyMatrix4(app.rig.matrixWorld);
    const yaw = app.rig.rotation.y + app.headYaw();
    const ahead = AHEAD * (app.riding ? app.ride.seat.far(0.5, 1.45) : 1);
    _q.setFromAxisAngle(UP, yaw - SIDE);
    _p.set(head.x - Math.sin(yaw) * ahead, head.y - 0.12, head.z - Math.cos(yaw) * ahead);
    this.inside.quanta.matrix.compose(_p, _q, _s.setScalar(SIZE));
    this.aim(); // the names start where they belong
  }

  step(dt) {
    const { going, veil } = this;
    if (going) {
      going.t += dt;
      if (going.t >= DARK && !going.crossed) { going.crossed = true; this.cross(going.into); }
      const dark = going.t < DARK ? going.t / DARK : 2 - going.t / DARK;
      veil.position.copy(this.app.head);
      veil.material.opacity = Math.min(1, Math.max(0, dark * 1.1));
      veil.visible = true;
      if (going.t >= 2 * DARK) { this.going = null; veil.visible = false; }
    }
    if (!this.on) return;
    this.seen += dt;
    this.inside.unfold(this.seen, 1.7);
    this.aim();
  }

  aim() {
    const { app, inside, eye } = this;
    eye.position.copy(app.head).applyMatrix4(app.rig.matrixWorld);
    eye.lookAt(_p.setFromMatrixPosition(inside.quanta.matrix));
    eye.updateMatrixWorld();
  }
}
const _v = new Vector3();
const _p = new Vector3();
const _s = new Vector3();
const _q = new Quaternion();
