// Headset input, read straight from the WebXR input sources each frame.
// Works with controllers and with bare hands: a pinch is a trigger, and a forefinger can press the
// buttons of the menu itself, which is then within its reach.
//
// Some devices tell only of the moment of a pinch or a touch, and nothing in between: Apple
// Vision Pro, where the ray goes from the eyes to what they look at, and phones, where it goes from
// the camera through the finger. Such a source is there from the pinch to its end, without a ray to see.
import { Vector3, Quaternion, Matrix4, Mesh, MeshBasicMaterial, CylinderGeometry, SphereGeometry, Group } from 'three';
import { Controller, expected } from './controller.js';
import { HandModel } from './hand.js';
import { Tips } from './tips.js';

const TAP_MS = 300;
const DEAD = 0.15;
const UP = new Vector3(0, 1, 0);
const [REACH, BEHIND] = [0.08, 0.04]; // m before and behind the menu where a fingertip means its buttons
const [TOUCH, FREE] = [0.007, 0.018]; // m from it, where a fingertip presses, and where it can press again
const PICKED = 0.1; // m that a controller moves when it is picked up
const PULL = 4; // how much further than a bare hand the detector goes at life size, as a hand has no stick to walk with
const LOST = 0.3; // s that the headset only guesses where a controller is, until its model goes
const FACE = 0.1; // m from the head, where one would look into it
const CALM = 20; // 1/s, how soon what is held follows a bare hand, which trembles

const brief = (source) => source.targetRayMode !== 'tracked-pointer';
/** There is a controller for this side, too. */
const held = (session, side) => { for (const s of session.inputSources) if (!s.hand && !brief(s) && s.handedness === side) return true; return false; };

class Hand {
  constructor(real, skin) {
    this.real = real; // the model of the controller
    this.skin = skin; // and of the bare hand
    this.near = false; // its fingertip is at the menu
    this.armed = false; // and has been off it since it last pressed
    this.tips = new Tips(real.side);
    this.source = null;
    this.tracked = false;
    this.pos = new Vector3(); // in rig space
    this.quat = new Quaternion();
    this.origin = new Vector3(); // in world space
    this.dir = new Vector3();
    this.was = [];
    this.select = 0; // time the trigger went down away from the panel, or 0
    this.squeeze = false;
    this.moved = false;
    this.menu = 0; // m, how far away the menu is that this hand moves, or 0
    this.at = new Vector3(); // where on the menu the ray holds it
    this.what = null; // that menu, or the histogram
    this.brief = false; // there only while it is pressed
    this.known = false; // the headset has seen the controller itself
    this.lost = 0; // s since it last did
    this.hold = new Vector3(); // in world space, what moves the detector: where the hand is
    this.far = 1; // m, for one without a hand: how far along its ray that is
    this.ray = new Group();
    const line = new Mesh(new CylinderGeometry(0.0012, 0.0012, 1, 6).translate(0, 0.5, 0).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x9a8f84 }));
    this.line = line;
    this.dot = new Mesh(new SphereGeometry(0.005, 12, 8), new MeshBasicMaterial({ color: 0xffffff }));
    // In place of the model, until it is there.
    this.body = new Mesh(new CylinderGeometry(0.011, 0.014, 0.1, 12).rotateX(-Math.PI / 2).translate(0, 0, 0.05), new MeshBasicMaterial({ color: 0x2b2724 }));
    this.ray.add(line, this.dot, this.body);
    this.ray.visible = false;
    for (const m of this.ray.children) { m.frustumCulled = false; m.material.transparent = true; m.renderOrder = 4; } // over labels and panel
  }
}

export class Input {
  /** `app` receives the actions; `rig` is the group that carries the user; `base` is where the models are. */
  constructor(app, rig, base) {
    this.app = app;
    this.rig = rig;
    const ready = (model) => app.renderer.compileAsync(model, app.camera, app.scene);
    this.hands = ['left', 'right'].map((side) => new Hand(new Controller(side, `${base}controllers/`, ready), new HandModel(side, `${base}hands/`, ready)));
    this.handy = false; // without controllers
    for (const h of this.hands) rig.add(h.ray, h.real, h.skin, h.tips);
    this.alone = this.swapped = false; // there is one controller, and its stick does what that of the other would
    this.grabbing = 0;
    this.holder = null; // the one hand that holds the detector
    this.grab = { p: new Vector3(), yaw: 0, d: 1, world: new Matrix4() };
    this.now = { p: new Vector3(), yaw: 0, d: 1 };
  }

  /** Get the controllers that this headset is likely to have, before there is a session. */
  async prepare() {
    const profiles = expected();
    if (profiles) await Promise.all(this.hands.map((h) => h.real.load(profiles)));
  }

  attach(session) {
    const { app } = this;
    this.reset();
    const hand = (e) => this.hands.find((h) => h.source === e.inputSource);
    const idle = () => app.ride?.on; // nothing that is pressed does anything
    session.addEventListener('selectstart', (e) => {
      if (idle()) return;
      if (brief(e.inputSource)) this.begin(e); // it points only now
      this.press(hand(e));
    });
    session.addEventListener('selectend', (e) => this.release(hand(e)));
    session.addEventListener('squeezestart', (e) => { if (idle()) return; const h = hand(e); this.app.kiosk?.touch(!!h && !!this.meet(h)); if (h && !this.take(h)) h.squeeze = true; });
    session.addEventListener('squeezeend', (e) => { const h = hand(e); if (h) { h.squeeze = false; h.menu = 0; } });
    session.addEventListener('inputsourceschange', ({ added = [], removed = [] }) => {
      if (![...added, ...removed].every(brief)) { this.reset(); return; }
      for (const h of this.hands) if ([...removed].includes(h.source)) this.drop(h);
    });
  }

  /** A source that is there only while it is pressed takes the place of a hand. */
  begin({ inputSource: source, frame }) {
    const { hands, app } = this;
    const own = hands[source.handedness === 'right' ? 1 : 0];
    const h = hands.find((o) => o.source === source) ?? (own.source && own.brief ? hands.find((o) => o !== own) : own);
    this.drop(h);
    h.source = source;
    h.brief = true;
    const space = app.renderer.xr.getReferenceSpace();
    if (!this.pose(h, frame, space)) return;
    const { x, y, z } = _v.setFromMatrixPosition(app.world.matrix).sub(h.origin);
    h.far = Math.min(3, Math.max(0.3, Math.hypot(x, y, z)));
    this.pose(h, frame, space);
  }

  drop(h) {
    h.source = null; h.tracked = false; h.select = 0; h.squeeze = false; h.moved = false; h.brief = h.known = false; h.lost = 0;
    h.was.length = 0; h.menu = 0; h.near = h.armed = false; h.ray.visible = h.real.visible = h.tips.visible = false; h.skin.hide(); h.tips.show = h.tips.since = 0;
  }

  reset() {
    for (const h of this.hands) this.drop(h);
    this.grabbing = 0;
    this.app.panel.setHover(null);
  }

  /** The nearer of the things that the ray of a hand meets: { distance, target, bar, what }. */
  meet(h) {
    let best = null;
    if (h.tracked) for (const what of this.app.menus) {
      const hit = what.hit(h.origin, h.dir);
      if (hit && !(best?.distance <= hit.distance)) { best = hit; best.what = what; }
    }
    return best;
  }

  press(h) {
    if (!h || h.near) return;
    const hit = this.meet(h);
    this.app.kiosk?.touch(!!hit);
    if (hit?.target) { if (h.source.hand) this.app.music?.foley?.tick(0.2); hit.target.run(); } // a hand feels nothing
    else if (hit) this.take(h);
    else { h.select = performance.now(); h.moved = false; }
  }

  /** Take hold of the menu where the ray meets its bar, or any part without a button. */
  take(h) {
    const hit = this.meet(h);
    if (!hit) return false;
    h.what = hit.what;
    for (const o of this.hands) if (o.what === h.what) o.menu = 0;
    h.menu = hit.distance;
    h.at.copy(h.origin).addScaledVector(h.dir, hit.distance);
    h.what.worldToLocal(h.at);
    return true;
  }

  release(h) {
    if (h) h.menu = 0;
    if (!h?.select) return;
    // A tap anywhere brings the panel back; a held trigger drags the detector.
    if (!h.moved && performance.now() - h.select < TAP_MS) this.app.togglePanel(true);
    h.select = 0;
  }

  /** A fingertip at the menu lights up what is under it, and presses it. */
  touch(h) {
    const { app } = this;
    const at = h.source.hand && h.skin.sure && !h.menu && !h.select && app.panel.under(_v.copy(h.skin.tip).applyMatrix4(this.rig.matrixWorld));
    h.near = !!at && at.far < REACH && at.far > -BEHIND;
    if (!h.near) { h.armed = !!at && at.far >= REACH; return null; }
    h.ray.visible = false;
    if (at.far > FREE) h.armed = true;
    else if (at.far < TOUCH && h.armed) {
      h.armed = false;
      app.kiosk?.touch(true);
      if (at.target) { app.music?.foley?.tick(0.2); at.target.run(); }
    }
    return at;
  }

  /** Where a hand is and where it points. */
  pose(h, frame, space, dt = 1) {
    const { rig } = this;
    const pose = frame.getPose(h.source.targetRaySpace, space);
    h.tracked = !!pose;
    h.ray.visible = h.tracked && !h.brief;
    if (!pose) return false;
    const { position: p, orientation: q } = pose.transform;
    h.pos.set(p.x, p.y, p.z);
    h.quat.set(q.x, q.y, q.z, q.w);
    h.ray.position.copy(h.pos);
    h.ray.quaternion.copy(h.quat);
    h.origin.copy(h.pos).applyMatrix4(rig.matrixWorld);
    h.dir.set(0, 0, -1).applyQuaternion(h.quat).transformDirection(rig.matrixWorld);
    if (h.source.hand && !h.brief) h.hold.lerp(h.origin, 1 - Math.exp(-dt * CALM)); else h.hold.copy(h.origin);
    if (h.brief) {
      const grip = h.source.gripSpace && frame.getPose(h.source.gripSpace, space);
      if (grip) h.hold.set(grip.transform.position.x, grip.transform.position.y, grip.transform.position.z).applyMatrix4(rig.matrixWorld);
      else h.hold.addScaledVector(h.dir, h.far);
    }
    return true;
  }

  /** The controller is where the hand is, which is not where the ray starts, nor does it point that way. */
  grip(h, frame, space, dt) {
    const { source, real, body } = h;
    const pose = real.model && !source.hand && source.gripSpace && frame.getPose(source.gripSpace, space);
    // Out of sight of its cameras a headset guesses, and may put it anywhere. One that never knows better is left as it is.
    const guess = !!pose?.emulatedPosition;
    if (pose && !guess) h.known = true;
    h.lost = pose && !guess ? 0 : h.lost + dt;
    const seen = !!pose && !(h.known && h.lost > LOST) && _v.copy(pose.transform.position).distanceTo(this.app.head) > FACE;
    if (real.visible !== seen) this.app.panel.draw(); // it says how to see what the buttons do
    real.visible = seen;
    body.visible = !source.hand && !real.model; // only for one without a model
    if (!pose) return;
    real.position.copy(pose.transform.position);
    real.quaternion.copy(pose.transform.orientation);
    if (source.gamepad) real.feel(source.gamepad);
  }

  update(dt, frame, space, session) {
    const { app } = this;
    if (app.ride?.on) { this.bare(frame, space, session); return; }
    for (const h of this.hands) if (h.brief) this.pose(h, frame, space);
    let n = 0;
    for (const source of session.inputSources) {
      if (n === 2) break;
      if (source.targetRayMode !== 'tracked-pointer' || (source.hand && held(session, source.handedness))) continue;
      // Hold on to a hand's slot, so a press and its release always pair up.
      const h = this.hands[source.handedness === 'right' ? 1 : 0];
      n++;
      if (h.brief) continue;
      if (h.source !== source && !source.hand) h.real.load(source.profiles);
      if (h.source !== source) h.hold.set(0, 0, 0);
      h.source = source;
      this.pose(h, frame, space, h.hold.lengthSq() ? dt : 1);
      this.grip(h, frame, space, dt);
      if (source.hand) { h.skin.load(); h.skin.pose(source.hand, frame, space, app.roomy, app.head); } else h.skin.hide();
      if (this.handy !== !!source.hand) { // the menu comes within reach, or goes back to where a ray is at ease
        this.handy = !!source.hand;
        app.panel.draw();
        if (app.panel.visible && !app.spots[app.scenery]) app.placePanel();
      }
      if (source.gamepad && !source.hand) this.pad(h, source, dt);
    }
    for (const h of this.hands) h.tips.update(dt, h.source?.hand ? h.skin : h.real, app, h.brief || h.select || h.squeeze || h.menu || h.near);
    this.point();
    for (const h of this.hands) if (h.menu && h.tracked) app.carryPanel(h.origin, h.dir, h.menu, h.at, h.what);
    this.drag();
  }

  laid = [null, null]; // where the controllers lay when someone was asked to take them

  /** Whether one of them has been picked up since. */
  picked() {
    return this.hands.some((h, i) => {
      if (!h.tracked || !h.source?.gamepad || h.source.hand) return false;
      this.laid[i] ??= h.pos.clone();
      return this.laid[i].distanceTo(h.pos) > PICKED;
    });
  }

  /** On the ride there is nothing to press, but one's own hands are there. */
  bare(frame, space, session) {
    const there = [null, null];
    if (!this.app.roomy) for (const { hand, handedness } of session.inputSources) if (hand) there[handedness === 'right' ? 1 : 0] = hand; // in the room one sees them anyway
    this.hands.forEach(({ skin }, i) => {
      if (!there[i]) { skin.hide(); return; }
      skin.load();
      skin.pose(there[i], frame, space, false, this.app.head);
    });
  }

  pad(h, { gamepad, handedness }, dt) {
    const { app } = this;
    const [x = 0, y = 0] = gamepad.axes.slice(gamepad.axes.length > 2 ? 2 : 0); // a stick, or a trackpad if there is none
    // Whoever has only one controller presses its stick to change what it does.
    const stick = !!gamepad.buttons[3]?.pressed;
    const pressed = stick && !h.was[3];
    h.was[3] = stick;
    if (pressed) app.kiosk?.touch(true);
    this.alone = !this.hands.some((o) => o !== h && o.tracked && !o.source?.hand);
    this.swapped = this.alone && this.swapped !== pressed;
    if (h.menu) { // the stick brings the menu nearer or sends it away
      if (Math.abs(y) > DEAD) h.menu = Math.min(3, Math.max(0.35, h.menu * (1 - 1.2 * y * dt)));
    } else if ((handedness === 'left') !== this.swapped) {
      if (Math.hypot(x, y) > DEAD) app.walk(x, y, dt);
    } else {
      // One or the other, so that a turn does not lift the user off the floor.
      const level = Math.abs(x) >= Math.abs(y);
      const push = level && Math.abs(x) > DEAD && !this.grabbing ? Math.sign(x) * ((Math.abs(x) - DEAD) / (1 - DEAD)) ** 1.5 : 0;
      app.spin(push, dt);
      if (!level && Math.abs(y) > 0.3) app.rise(-y, dt);
    }
    if (Math.hypot(x, y) > 0.3) app.kiosk?.touch();
    for (const i of [4, 5]) {
      const down = !!gamepad.buttons[i]?.pressed;
      if (down && !h.was[i]) {
        app.kiosk?.touch(true);
        if (handedness === 'right') app.stepEvent(i === 4 ? 1 : -1); // A, B
        else if (i === 4) app.inside.immerse.toggle(); // X
        else app.togglePanel(); // Y
      }
      h.was[i] = down;
    }
    // A button may have put the user elsewhere, after the hands were placed: the grab starts from where they are now.
    if (this.grabbing < 0) for (const o of this.hands) o.hold.copy(o.pos).applyMatrix4(this.rig.matrixWorld);
  }

  point() {
    let hover = null;
    let bar = null;
    let press = 0;
    for (const h of this.hands) {
      if (!h.tracked) continue;
      const at = this.touch(h);
      if (h.near) { hover = at.target ?? hover; h.dot.visible = false; press = 1 - Math.max(0, at.far) / REACH; continue; }
      const hit = h.select || h.squeeze || h.menu ? null : this.meet(h);
      h.dot.visible = !!hit;
      if (hit) {
        hover = hit.target ?? hover;
        if (hit.bar) bar = hit.what;
        h.dot.position.set(0, 0, -hit.distance);
      }
      h.line.scale.z = h.menu || (hit ? hit.distance : 0.25);
    }
    for (const m of this.app.menus) m.setBar(bar === m, this.hands.some((h) => h.menu && h.what === m));
    this.app.panel.setHover(hover);
    this.app.panel.glow.material.opacity = 0.13 + 0.2 * press;
  }

  /** One hand moves and turns the detector; two hands also scale it. That is for one's own room. In VR
   *  the detector stays where it is and as large as it is, and one walks around it with the sticks. Only a
   *  bare hand, which has none, can pull it along there. The diagram of the collision can be held in both. */
  drag() {
    const { now, grab, app } = this;
    const micro = app.inside.immerse.on;
    const fixed = !app.roomy && !micro;
    let held = this.hands.filter((h) => h.tracked && (h.squeeze || (h.select && performance.now() - h.select >= TAP_MS)) && !(fixed && !h.source.hand && !h.brief));
    if (fixed && held.length > 1) held = [held.includes(this.holder) ? this.holder : held[0]];
    if (held.length === 1 && held[0] !== this.holder) this.grabbing = -1; // the other hand holds on
    this.holder = held.length === 1 ? held[0] : null;
    // At life size a bare hand pulls it along, and does not turn it: the far end would swing with each tremble.
    const pull = held.length === 1 && held[0].source.hand && !held[0].brief && !micro && app.world.matrix.getMaxScaleOnAxis() > 0.5;
    if (held.length) {
      const [a, b] = held;
      if (b) {
        now.p.addVectors(a.hold, b.hold).multiplyScalar(0.5);
        now.yaw = Math.atan2(b.hold.x - a.hold.x, b.hold.z - a.hold.z);
        now.d = Math.max(0.02, a.hold.distanceTo(b.hold));
      } else {
        now.p.copy(a.hold);
        now.yaw = a.brief || pull ? 0 : 2 * Math.atan2(a.quat.y, a.quat.w); // eyes that look elsewhere turn nothing
        now.d = 1;
      }
      for (const h of held) h.moved = true;
    }
    // Start again whenever the number of hands changes, so nothing jumps.
    if (held.length !== this.grabbing) {
      this.grabbing = held.length;
      grab.p.copy(now.p); grab.yaw = now.yaw; grab.d = now.d;
      grab.world.copy(app.inside.immerse.on ? app.inside.quanta.matrix : app.world.matrix);
      return;
    }
    if (!held.length) return;
    const from = Math.hypot(grab.world.elements[0], grab.world.elements[1], grab.world.elements[2]);
    const s = Math.min(app.roomy && !micro ? 0.25 : 2, Math.max(micro ? 0.1 : 0.02, (from * now.d) / grab.d)) / from;
    _q.setFromAxisAngle(UP, now.yaw - grab.yaw);
    if (pull) now.p.sub(grab.p).multiplyScalar(PULL).add(grab.p);
    _m.compose(now.p, _q, _s.setScalar(s)).multiply(_t.makeTranslation(-grab.p.x, -grab.p.y, -grab.p.z)).multiply(grab.world);
    if (micro) app.inside.quanta.matrix.copy(_m); else app.moveWorld(_m);
  }
}

const _q = new Quaternion();
const _v = new Vector3();
const _s = new Vector3();
const _m = new Matrix4();
const _t = new Matrix4();
