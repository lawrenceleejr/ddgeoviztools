// Zoomed in as far as it goes, one can push on. The view gives a little and springs
// back; pushed hard enough it breaks through, to the collision itself (quanta.js).
import { Scene, Spherical, Vector3 } from 'three';
import { Quanta, formula } from './quanta.js';
import { Immerse } from './immerse.js';

const $ = (id) => document.getElementById(id);
export const NEAREST = 0.06; // m from the collision, before pushing
const WHEEL = 1500; // px of scrolling that break through
export const PINCH = 0.95; // and how far apart fingers have to go, as a logarithm
const CENTRE = new Vector3(0, 0.22, 0);
const smooth = (x) => { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); };

export class Inside {
  constructor(app, overlay) {
    this.app = app;
    this.scene = new Scene();
    this.quanta = new Quanta(overlay);
    this.scene.add(this.quanta);
    this.on = false;
    this.going = null;
    this.push = this.pressed = 0; // what has been asked for, and what shows
    this.out = 0;
    this.idle = 1;
    this.near = 0; // s at the closest
    this.quanta.set('');
    this.immerse = new Immerse(app, this); // for a headset
  }

  /** Feel for pushing: the wheel, and two fingers moving apart. */
  listen(canvas) {
    const down = new Map();
    let apart = 0;
    canvas.addEventListener('wheel', (e) => {
      const px = e.deltaY * [1, 16, innerHeight][e.deltaMode] * (e.ctrlKey ? 10 : 1);
      this.pushed(Math.max(-0.08, Math.min(0.08, -px / WHEEL)));
    }, { passive: true });
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { down.set(e.pointerId, e); apart = 0; } });
    canvas.addEventListener('pointermove', (e) => {
      if (!down.has(e.pointerId)) return;
      down.set(e.pointerId, e);
      if (down.size !== 2) return;
      const [a, b] = down.values();
      const now = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (apart) this.pushed(Math.log(now / apart) / PINCH);
      apart = now;
    });
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, (e) => { down.delete(e.pointerId); apart = 0; });
  }

  pushed(by) {
    if (this.going || this.app.glide) return;
    if (this.on) {
      const { orbit } = this.app;
      if (by < 0 && orbit.getDistance() > orbit.maxDistance * 0.99) this.out -= by;
      if (this.out > 0.45) this.leave();
      return;
    }
    if (this.near < 0.25) return; // arriving with a swing is not pushing
    this.push = Math.min(1.05, Math.max(0, this.push + by));
    if (by > 0) this.idle = 0;
  }

  get allowed() { const { app } = this; return !app.tour.on && !app.opening && !app.renderer.xr.isPresenting && app.events.length > 0 && (!app.run.on || !!app.run.view); }

  enter() {
    const { app } = this;
    if (this.on || this.going || !this.allowed) return;
    app.hold();
    app.options.toggle(false);
    this.push = 0;
    app.run.play(false);
    if (app.music.playing) app.music.foley?.thud();
    if (app.calm.matches) { this.arrive(); return; }
    app.orbit.enableZoom = false;
    this.going = { t: 0, into: true, from: app.camera.position.distanceTo(app.orbit.target) };
  }

  leave(now = this.app.calm.matches) {
    if (this.immerse.on || this.immerse.going) { this.immerse.leave(); return; }
    if (now && !this.on) { // on the way in, or nearly out
      this.going = null;
      this.push = this.pressed = 0;
      veil(0);
      this.app.orbit.enableZoom = true;
      return;
    }
    if (!this.on || (this.going && !now)) return;
    if (now) { this.depart(); this.going = null; veil(0); this.app.orbit.enableZoom = true; return; }
    this.app.glide = null;
    this.app.orbit.enableZoom = false;
    this.going = { t: 0, into: false };
  }

  /** The other side. */
  arrive() {
    const { app } = this;
    const { camera, orbit } = app;
    this.on = true;
    this.out = this.pressed = this.push = 0;
    this.show();
    document.body.classList.add('inside');
    $('inside').hidden = false;
    app.subject = null;
    app.glide = null;
    app.resize();
    // From the side one was on, but not along the beam, where it would all lie in one line.
    const at = new Spherical().setFromVector3(_v.copy(camera.position).sub(orbit.target));
    const turn = innerWidth < innerHeight ? 0.66 : 0.5;
    const side = Math.sin(at.theta) < 0 ? -1 : 1;
    at.theta = side * (Math.PI / 2 - turn * (Math.cos(at.theta) < 0 ? -1 : 1));
    at.phi = Math.PI / 2 - 0.2;
    orbit.target.copy(CENTRE);
    at.radius = this.limits();
    camera.position.setFromSpherical(at).add(CENTRE);
    this.seen = 0;
    app.focus = app.calm.matches ? 0 : at.radius * 0.45;
    app.stood = undefined;
    orbit.autoRotate = !app.calm.matches;
    app.changed();
    app.refocus('i-head');
  }

  depart() {
    const { app } = this;
    const { camera, orbit } = app;
    this.on = false;
    document.body.classList.remove('inside');
    $('inside').hidden = true;
    const at = _v.copy(camera.position).sub(orbit.target).normalize();
    Object.assign(orbit, { minDistance: NEAREST, maxDistance: 40, maxPolarAngle: 1.62, autoRotate: false });
    orbit.target.set(0, 0, 0);
    if (at.y < 0.1) { at.y = 0.1; at.normalize(); }
    camera.position.copy(at).multiplyScalar(0.2);
    app.focus = 0.2;
    app.subject = null;
    app.stood = undefined;
    app.resize();
    app.glideTo(new Spherical().setFromVector3(at.multiplyScalar(2.6)), new Vector3(), 1.3);
    app.showCurrent();
    app.refocus('open');
  }

  /** How far away all of it fits beside the words. */
  limits() {
    const { app } = this;
    const [right, below, above] = app.options.covered;
    const tan = Math.tan((app.camera.fov * Math.PI) / 360);
    const fit = Math.max((1.75 * innerHeight) / (innerWidth - Math.abs(right)), ((innerWidth < innerHeight ? 1.8 : 2.1) * innerHeight) / (innerHeight - below - above)) / tan;
    Object.assign(app.orbit, { minDistance: 1.1, maxDistance: fit * 1.25, maxPolarAngle: 2.7 });
    this.fit = fit;
    return fit;
  }

  /** The sentences about the process, for whoever wants them. */
  more(on = $('i-text').hidden) {
    $('i-text').hidden = !on;
    $('i-more').textContent = on ? 'Less' : 'More info';
    $('i-more').setAttribute('aria-expanded', on);
    if (!this.on) return;
    const { app } = this;
    const { fit } = this;
    app.resize(); // the words take room, so the diagram makes some
    const at = new Spherical().setFromVector3(_v.copy(app.camera.position).sub(app.orbit.target));
    at.radius *= this.fit / fit;
    app.glideTo(at, app.orbit.target, 0.5);
  }

  /** The process of the event that is chosen. */
  show() {
    const { quanta, app } = this;
    quanta.set(app.event?.process);
    const { name, text, formula: f } = quanta.process;
    $('i-head').textContent = name;
    $('i-formula').innerHTML = formula(f);
    $('i-text').textContent = text;
    this.first = true;
  }

  /** It opens out from a point. */
  unfold(t, time) {
    const k = this.app.calm.matches ? 1 : 1 - (1 - Math.min(1, t / time)) ** 3;
    this.quanta.spread.position.copy(CENTRE).multiplyScalar(1 - (0.12 + 0.88 * k));
    this.quanta.spread.scale.setScalar(0.12 + 0.88 * k);
  }

  /** Before the camera's own step. */
  step(dt) {
    const { app, going } = this;
    const { orbit, camera } = app;
    if (going) {
      going.t += dt;
      if (going.into) {
        if (!this.on) {
          const k = Math.min(1, going.t / 0.5);
          veil(smooth((k - 0.25) / 0.7));
          if (k === 1) { this.arrive(); going.t = 0; }
        } else {
          veil(1 - smooth(going.t / 0.7));
          if (going.t > 1.2) { this.going = null; orbit.enableZoom = true; }
        }
      } else if (this.on) {
        veil(smooth(going.t / 0.35));
        if (going.t > 0.35) { this.depart(); going.t = 0; }
      } else {
        veil(1 - smooth(going.t / 0.6));
        if (going.t > 0.6) { this.going = null; orbit.enableZoom = true; }
      }
    }
    if (this.on) {
      this.out *= Math.exp(-dt * 1.5);
      this.seen += dt;
      this.unfold(this.seen, 1.7);
    } else if (camera.position.length() < 1.2 && orbit.target.lengthSq() > 1e-12) {
      // Two fingers never move quite evenly: this close, the collision stays in the middle.
      _v.copy(orbit.target).multiplyScalar(Math.exp(-dt * 4)).sub(orbit.target);
      orbit.target.add(_v);
      camera.position.add(_v);
    }
  }

  /** After it: the view gives way as it is pushed. */
  give(dt) {
    const { app } = this;
    const { orbit, camera } = app;
    if (this.on) return;
    const d = orbit.getDistance();
    const close = d < NEAREST * 1.02 && this.allowed && !app.glide;
    this.near = close ? this.near + dt : 0;
    if (!close && !this.going) this.push = 0;
    this.idle += dt;
    if (this.idle > 0.35) this.push *= Math.exp(-dt * 2.2);
    if (!this.going) {
      const was = this.pressed;
      this.pressed += Math.min(1.3 * dt, (this.push - this.pressed) * (1 - Math.exp(-dt * 10)));
      if (this.push < 0.003 && this.pressed < 0.003) this.pressed = 0;
      if (app.music.knocks && Math.floor(this.pressed * 6) > Math.floor(was * 6) && navigator.userActivation?.hasBeenActive) navigator.vibrate?.(6 + 14 * this.pressed);
    }
    const p = this.going ? 1 : this.pressed;
    if (p > 0) {
      const last = this.going ? Math.min(1, this.going.t / 0.5) : 0;
      let k = (1 - 0.62 * p) * (1 - 0.9 * smooth(last));
      if (this.going && this.going.from > NEAREST) k *= (this.going.from * 0.2 ** (last * 3)) / this.going.from;
      camera.position.sub(orbit.target).multiplyScalar(k).add(orbit.target);
      // It trembles when it is about to give.
      if (!app.calm.matches && p > 0.55) camera.rotateZ(0.012 * (p - 0.55) * Math.sin(performance.now() * 0.071));
    }
    if (!app.ride?.on) app.music.foley?.strain(this.going ? 0 : this.pressed); // the ride has its own use for it
    this.ring(!this.going && this.near > 0.25);
    if (!this.going && this.pressed > 0.97) this.enter();
  }

  ring(there) {
    const el = $('press');
    if (el.classList.contains('on') !== there) el.classList.toggle('on', there);
    if (!there) return;
    const [x, y] = this.app.shift;
    el.style.transform = `translate(${innerWidth / 2 - x}px, ${innerHeight / 2 - y}px)`;
    el.style.setProperty('--p', this.pressed.toFixed(3));
  }

  /** Once a frame while it shows. */
  update(dt) {
    const { app } = this;
    if (this.immerse.on) {
      if (this.quanta.update(dt, app.calm.matches, this.immerse.eye) && this.first) { this.first = false; app.collide(); }
      return;
    }
    const [right, below, above] = app.options.covered;
    const free = [Math.max(0, -right) + 14, Math.max(above, document.querySelector('.title').getBoundingClientRect().bottom) + 8, innerWidth - Math.max(0, right) - 14, innerHeight - Math.max(below, $('inside').hidden ? 0 : 60)];
    const met = this.quanta.update(dt, app.calm.matches, app.camera, free);
    if (met && this.first) { this.first = false; app.collide(); }
  }
}
const _v = new Vector3();
const veil = (a) => { $('veil').style.opacity = a.toFixed(3); };
