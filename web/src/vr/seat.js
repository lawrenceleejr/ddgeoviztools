// The ride on a flat screen: a computer, a phone, or the browser window of a headset. Someone
// sits there whose head stays where it is, and the page's camera is their eyes. Dragging turns the
// head for a while. The captions are type on the page, and below them are the buttons of a film.
import { Euler, Vector3 } from 'three';

const EYES = new Vector3(0, 1.6, 0); // m, in the space of the rig
const LOOK = [2.6, 1.1]; // rad that the head turns to a side, and up or down
const LINGER = 2.5; // s after letting go until it turns back to the front
const WATCH = 3; // s without a movement of the mouse until the buttons go
const TALL = [55, 78]; // degrees, how much is seen from top to bottom, at least and at most
const ACROSS = 52; // and from side to side, if that allows it
export const FLAT_FLOOR = -5.98; // the page shows the whole detector; in a headset and on the ride the floor is where you stand
const $ = (id) => document.getElementById(id);
const rad = (deg) => (deg * Math.PI) / 360; // half of it

export class Seat {
  yaw = 0;
  pitch = 0;
  free = Infinity; // s since the picture was let go
  quiet = 0; // s since anyone did something
  at = -1; // the line that the buttons show

  constructor(ride) {
    this.ride = ride;
    const { app } = ride;
    const root = this.root = $('ride');
    let from = null;
    const wake = () => { this.quiet = 0; };
    root.addEventListener('pointerdown', (e) => {
      if (!e.isPrimary) return;
      from = { x: e.clientX, y: e.clientY };
      root.setPointerCapture(e.pointerId);
    });
    root.addEventListener('pointermove', (e) => {
      if (!from || !e.isPrimary) return;
      // What is under the finger stays there.
      const k = (2 * Math.tan(rad(app.camera.fov))) / innerHeight;
      this.yaw = Math.max(-LOOK[0], Math.min(LOOK[0], this.yaw + (e.clientX - from.x) * k));
      this.pitch = Math.max(-LOOK[1], Math.min(LOOK[1], this.pitch + (e.clientY - from.y) * k));
      from = { x: e.clientX, y: e.clientY };
      this.free = 0;
    });
    for (const type of ['pointerup', 'pointercancel']) root.addEventListener(type, (e) => { if (e.isPrimary) from = null; });
    this.holds = () => !!from;
    for (const type of ['pointerdown', 'pointermove', 'keydown', 'focusin']) addEventListener(type, () => { if (ride.on) wake(); }, { capture: true, passive: true });
    $('d-back').onclick = () => ride.go(ride.index - 1);
    $('d-next').onclick = () => ride.go(ride.index + 1);
    $('d-play').onclick = () => ride.play();
    $('d-end').onclick = () => { ride.over = true; };
    addEventListener('keydown', (e) => {
      if (!ride.on || !ride.flat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && !document.fullscreenElement) ride.over = true;
      if (e.key === ' ' && !e.target.matches?.('button, a')) { e.preventDefault(); ride.play(); }
      const way = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key];
      if (way) { e.preventDefault(); ride.go(ride.index + way); }
    });
  }

  sit() {
    const { app, lines } = this.ride;
    const { camera, orbit } = app;
    this.before = { at: camera.position.clone(), to: orbit.target.clone(), turned: orbit.autoRotate };
    orbit.enabled = false;
    app.glide = app.subject = app.tap = null;
    app.guide.visible = false;
    app.guide.wait = 0;
    app.rig.remove(camera); // it is given the place of the eyes
    app.studio.setRoom(true, 0); // one stands on the floor here
    $('d-line').replaceChildren(...lines.map((l, i) => {
      const b = document.createElement('button');
      b.style.flexGrow = (l.end - l.t).toFixed(2);
      b.setAttribute('aria-label', `Part ${i + 1} of ${lines.length}`);
      b.onclick = () => this.ride.go(i);
      b.append(document.createElement('i'));
      return b;
    }));
    this.at = -1;
    this.quiet = 0;
    this.root.hidden = $('drive').hidden = false;
    document.body.classList.add('riding');
    this.face();
    app.resize();
    this.tell();
  }

  /** `go`: from here on without a jump. */
  rise(go) {
    const { app } = this.ride;
    const { camera, orbit, rig } = app;
    this.root.hidden = $('drive').hidden = true;
    document.body.classList.remove('riding', 'watching');
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.add(camera);
    rig.updateMatrixWorld();
    app.head.copy(EYES);
    app.headQuat.identity();
    app.studio.setRoom(true, FLAT_FLOOR);
    orbit.target.copy(go ? orbit.target.set(0, 0, 0) : this.before.to);
    if (!go) camera.position.copy(this.before.at);
    camera.lookAt(orbit.target);
    orbit.enabled = true;
    orbit.autoRotate = this.before.turned && !app.calm.matches;
    app.stood = app.stoodAt = undefined;
    app.resize();
  }

  /** To the front, at once, and in focus. */
  face() {
    const { app } = this.ride;
    app.focus = 0;
    this.yaw = this.pitch = 0;
    app.head.copy(EYES);
    app.headQuat.identity();
  }

  look(dt) {
    const { app, paused } = this.ride;
    this.free += dt;
    if (this.holds()) this.free = 0;
    if (this.free > LINGER) {
      const k = app.calm.matches ? 0 : Math.exp(-dt * 2.2 * Math.min(1, this.free - LINGER));
      this.yaw *= k;
      this.pitch *= k;
    }
    app.headQuat.setFromEuler(_e.set(this.pitch + this.ride.near * this.down, this.yaw, 0, 'YXZ'));
    this.quiet += dt;
    document.body.classList.toggle('watching', !paused && this.quiet > WATCH && !document.querySelector('#drive :focus-visible, #d-line :focus-visible'));
  }

  /** The camera to where the eyes are now, once the ride has moved. */
  place(dt) {
    const { app } = this.ride;
    const { camera, rig, orbit, inside } = app;
    camera.position.copy(app.head).applyMatrix4(rig.matrixWorld);
    camera.quaternion.copy(rig.quaternion).multiply(app.headQuat);
    if (inside.on) orbit.target.setFromMatrixPosition(inside.quanta.matrix); else orbit.target.set(0, 0, 0); // what is in focus
    camera.updateMatrixWorld();
    app.reach();
    if (app.lensOn && !inside.on) app.plate.look(camera, orbit.getDistance(), dt); else app.plate.rested = 0;
  }

  get fov() { return Math.min(TALL[1], Math.max(TALL[0], (Math.atan((Math.tan(rad(ACROSS)) * innerHeight) / innerWidth) * 360) / Math.PI)); }

  /** rad, down to the collision point, as far as it takes to see that in the middle of what title and captions leave free.
   *  With a headset on one looks there by oneself. */
  get down() {
    const { x, y, z } = this.ride.app.camera.position;
    const at = innerWidth < innerHeight ? 0.56 : 0.47; // of the height, from the top
    const below = Math.atan((2 * at - 1 + this.covered / innerHeight) * Math.tan(rad(this.fov)));
    return Math.min(0, below - Math.atan2(y, Math.hypot(x, z)));
  }

  /** How much farther away than in a headset one is, where there are `wide` m to each side to see from 1 m. */
  far(wide, least = 1) { return Math.max(least, wide / (Math.tan(rad(this.fov)) * (innerWidth / innerHeight))); }

  /** What the words take away at the bottom, px. */
  get covered() { return innerHeight * (innerWidth < innerHeight || innerHeight < 520 ? 0.3 : 0.16); }

  /** How far below the eyes the handrail has to be for its front to lie just above the words, m from the eyes at 1 m. */
  get under() { return (1 - 2 * (this.covered / innerHeight + 0.03)) * Math.tan(rad(this.fov)); }

  caption(text, ink) {
    const el = $('d-text');
    if (el.textContent !== text) el.textContent = text;
    el.style.opacity = ink.toFixed(3);
  }

  /** It is there after the ride, too, until one can see again. */
  dark(a) { const el = $('d-dark'); el.hidden = !(a > 0); el.style.opacity = a.toFixed(3); }

  /** What the buttons and the line show. */
  tell() {
    const { ride } = this;
    const { index, lines, paused } = ride;
    const now = lines[index];
    const bar = $('d-line').children;
    bar[index].firstChild.style.transform = `scaleX(${Math.min(1, Math.max(0, (ride.t - now.t) / (now.end - now.t))).toFixed(4)})`;
    const state = `${index} ${paused}`;
    if (state === this.at) return;
    this.at = state;
    [...bar].forEach((b, i) => {
      if (i !== index) b.firstChild.style.transform = `scaleX(${i < index ? 1 : 0})`;
      if (i === index) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    $('d-back').disabled = index === 0;
    $('d-next').disabled = index === lines.length - 1;
    const b = $('d-play');
    b.setAttribute('aria-pressed', !paused);
    b.setAttribute('aria-label', paused ? 'Go on with the ride' : 'Pause the ride');
    b.title = paused ? 'Go on (space)' : 'Pause (space)';
  }
}
const _e = new Euler();
