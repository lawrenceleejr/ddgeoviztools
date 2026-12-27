// MAIA in the headset. Everything is loaded and on the GPU before a session can
// start, so the first frame the headset shows is already the detector.
import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Color, Vector3, Euler, Quaternion,
  Matrix4,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadDetector, Detector } from './detector.js';
import { EventView, parseEvent } from './event.js';
import { Labels } from './labels.js';
import { Panel } from './panel.js';
import { Input } from './input.js';
import { FrameStats } from './stats.js';
import { light, Shadow } from './light.js';
import { Studio } from './studio.js';
import { Lens } from './lens.js';

const BASE = import.meta.env.BASE_URL;
const EVENTS = ['event_0000.json', 'event_0001.json', 'event_0002.json'];
const VOID = new Color('#0a0a0b');
const OVERLAY = 3; // layer of the labels, which the lens must not blur
const coarse = matchMedia('(pointer: coarse)');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const WALK = 2.5; // m/s
const RISE = 1.5;
const FLAT_FLOOR = -5.98; // the page shows the whole detector; in VR the floor is where you stand
const forceLens = new URLSearchParams(location.search).has('lens');
const $ = (id) => document.getElementById(id);

// Where the user stands, and how the detector is set down, for each scale.
// The detector's opening faces +x.
const PLACES = {
  life: { scale: 1, world: [0, 0, 0], stand: [9.5, 0, 4], look: [0, 0, 0] },
  table: { scale: 0.1, world: [0, 1.0, 0], stand: [1.35, 0, 0.5], look: [0, 0, 0] },
};

class App {
  light = light;

  async init() {
    const canvas = $('gl');
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false; // one frame is several passes
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    this.renderer.xr.setFramebufferScaleFactor(1.1);
    this.renderer.xr.setFoveation(0.5);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.renderer.setAnimationLoop(null);
      this.renderer.xr.getSession()?.end().catch(() => {});
      this.fail('The graphics driver reset. Reload the page to continue.');
    });

    this.scene = new Scene();
    this.scene.background = VOID;
    this.camera = new PerspectiveCamera(40, 1, 0.05, 80);
    this.camera.position.set(13.6, 7.2, 10.2);
    this.camera.layers.enable(OVERLAY);
    this.rig = new Group();
    this.rig.add(this.camera);
    this.world = new Group();
    this.world.matrixAutoUpdate = false;
    this.scene.add(this.rig, this.world);

    const [model] = await Promise.all([
      loadDetector(BASE, (f) => { $('status').textContent = `Loading ${Math.round(f * 100)} %`; }),
      document.fonts.load('500 21px Inter'),
      document.fonts.load('400 19px "IBM Plex Mono"'),
    ]);
    // The collaboration's mark, for the panel. Nothing depends on it.
    const logo = document.querySelector('.title img');
    this.logo = await logo.decode().then(() => logo, () => null);
    this.detector = new Detector(model);
    this.groups = model.info.groups;
    this.shown = this.groups.map(() => true);
    this.labels = new Labels(this.groups);
    this.labels.uniforms.uShow = this.detector.uniforms.uShow;
    this.labels.material.uniforms.uShow = this.detector.uniforms.uShow;
    this.labels.layers.set(OVERLAY);
    this.shadow = new Shadow(this.detector);
    this.world.add(this.detector, this.labels);
    this.studio = new Studio(this.world);
    this.scene.add(this.studio);
    this.lens = new Lens();
    this.labels.uniforms.uDepth.value = this.lens.sharp.depthTexture;

    this.events = [];
    this.eventIndex = 0;
    this.showEvent = true;
    this.showLabels = true;
    this.cut = 90;
    this.scaleName = 'life';
    this.panel = new Panel(this);
    this.panel.visible = false;
    this.scene.add(this.panel);
    this.input = new Input(this, this.rig);
    this.stats = new FrameStats();

    const loaded = await Promise.allSettled(EVENTS.map(async (name) => {
      const r = await fetch(`${BASE}vr/events/${name}`);
      if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
      return { name: 'generated sample', view: new EventView(parseEvent(await r.json())) };
    }));
    this.events = loaded.filter((e) => e.status === 'fulfilled').map((e) => e.value);
    for (const e of loaded) if (e.status === 'rejected') console.error(e.reason);
    for (const e of this.events) { e.view.visible = false; this.world.add(e.view); }

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.minDistance = 0.3;
    this.orbit.maxDistance = 40;
    this.orbit.maxPolarAngle = 1.62;
    // Pinching moves the camera, never the page. iOS ignores the viewport tag.
    for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
    // The camera drifts until someone takes hold of it.
    this.orbit.autoRotate = !calm.matches;
    this.orbit.autoRotateSpeed = 0.25;
    this.orbit.addEventListener('start', () => { this.orbit.autoRotate = false; this.held = true; });
    this.setCut(90);
    this.setWorld('life');
    this.studio.setRoom(true, FLAT_FLOOR);
    this.lensOn = !new URLSearchParams(location.search).has('nolens');
    this.slow = 0;
    this.focus = calm.matches ? 0 : 4; // the opening focus pull starts here
    this.showCurrent();
    this.resize();
    addEventListener('resize', () => this.resize());

    // Upload every buffer, texture and shader now: nothing may hitch later.
    for (const e of this.events) e.view.visible = true;
    this.panel.visible = true;
    for (const h of this.input.hands) h.ray.visible = true;
    this.draw(false);
    this.draw(this.lensOn);
    for (const h of this.input.hands) h.ray.visible = false;
    this.panel.visible = false;
    this.showCurrent();

    this.last = 0;
    this.renderer.setAnimationLoop((t, frame) => this.frame(t, frame));
    await this.page();
    $('status').textContent = '';
    document.body.dataset.ready = 'true';
  }

  // ── flat page ────────────────────────────────────────────────────────────

  async page() {
    $('prev').onclick = () => this.stepEvent(-1);
    $('next').onclick = () => this.stepEvent(1);
    $('cut').oninput = (e) => this.setCut(Number(e.target.value));
    $('file').onchange = (e) => this.openFiles([...e.target.files]).finally(() => { e.target.value = ''; });
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowRight') this.stepEvent(1);
      if (e.key === 'ArrowLeft') this.stepEvent(-1);
    });
    for (const [id, mode] of [['vr', 'immersive-vr'], ['ar', 'immersive-ar']]) {
      const ok = await navigator.xr?.isSessionSupported(mode).catch(() => false);
      $(id).hidden = !ok;
      $(id).onclick = () => this.start(mode);
    }
    $('noxr').hidden = !($('vr').hidden && $('ar').hidden);
  }

  async openFiles(files) {
    const added = [];
    const bad = [];
    for (const f of files) {
      try {
        added.push({ name: f.name, view: new EventView(parseEvent(JSON.parse(await f.text()))) });
      } catch (e) {
        bad.push(`${f.name}: ${e instanceof SyntaxError ? 'not valid JSON' : e.message}`);
      }
    }
    $('error').textContent = bad.join(' ');
    if (!added.length) return;
    for (const e of this.events) { this.world.remove(e.view); e.view.dispose(); }
    this.events = added;
    this.eventIndex = 0;
    for (const e of added) this.world.add(e.view);
    this.showCurrent();
  }

  fail(message) {
    $('error').textContent = message;
    document.body.dataset.error = 'true';
  }

  resize() {
    if (this.renderer.xr.isPresenting) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.sizeLens();
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.fov = innerWidth < innerHeight ? 50 : 40;
    // Open with the whole detector in view on a narrow screen; once someone has
    // moved the camera, turning the phone leaves it where they put it.
    if (coarse.matches && !this.held) this.camera.position.setLength(Math.max(18.4, 15 / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect)));
    this.camera.updateProjectionMatrix();
  }

  // ── session ──────────────────────────────────────────────────────────────

  async start(mode) {
    if (this.starting || this.renderer.xr.isPresenting) return;
    this.starting = true;
    $('error').textContent = '';
    let session;
    try {
      session = await navigator.xr.requestSession(mode, { requiredFeatures: ['local-floor'], optionalFeatures: ['layers', 'hand-tracking'] });
      session.addEventListener('end', () => this.ended());
      const ar = session.environmentBlendMode && session.environmentBlendMode !== 'opaque';
      this.saved = { position: this.camera.position.clone(), quaternion: this.camera.quaternion.clone() };
      this.orbit.enabled = false;
      this.scene.background = ar ? null : VOID;
      this.studio.setRoom(!ar, 0);
      this.stats.start(session);
      this.input.attach(session);
      this.pending = ar ? 'table' : 'life';
      await this.renderer.xr.setSession(session);
      this.renderer.xr.getReferenceSpace().addEventListener('reset', () => { this.pending = this.scaleName; });
      this.stats.setRate(session, 90);
    } catch (e) {
      console.error(e);
      if (session) await session.end().catch(() => {});
      this.fail(`The headset session could not start (${e.message || e.name}). Try again.`);
    } finally {
      this.starting = false;
    }
  }

  exit() { this.renderer.xr.getSession()?.end().catch(() => {}); }

  ended() {
    this.input.reset();
    this.pending = null;
    this.panel.visible = false;
    this.studio.setRoom(true, FLAT_FLOOR);
    light.uFine.value = 1;
    this.scene.background = VOID;
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.setWorld('life');
    if (this.saved) {
      this.camera.position.copy(this.saved.position);
      this.camera.quaternion.copy(this.saved.quaternion);
      this.camera.scale.setScalar(1);
    }
    this.orbit.enabled = true;
    this.resize();
    $('session').textContent = this.stats.summary();
  }

  // ── frame ────────────────────────────────────────────────────────────────

  frame(time, frame) {
    // After a pause (headset off, system menu) carry on without a jump.
    const dt = Math.min(0.05, Math.max(0, (time - this.last) / 1000));
    this.last = time;
    const session = frame && this.renderer.xr.getSession();
    if (session) {
      const space = this.renderer.xr.getReferenceSpace();
      const pose = space && frame.getViewerPose(space);
      if (pose) {
        this.head.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
        const q = pose.transform.orientation;
        this.headQuat.set(q.x, q.y, q.z, q.w);
        if (this.pending) { this.place(this.pending); this.pending = null; this.togglePanel(true); }
        if (session.visibilityState === 'visible') this.input.update(dt, frame, space, session);
      }
      if (this.stats.tick(time, session, this.renderer) && this.panel.visible) this.panel.setFps(this.stats.fps);
    } else if (this.orbit.enabled) {
      this.orbit.update(dt);
      this.watch(time);
    }
    if (!calm.matches) light.uTime.value += dt;
    this.events[this.eventIndex]?.view.update(dt);
    this.draw(!session && this.lensOn, dt);
  }

  draw(lens, dt = 0) {
    const { renderer, scene, camera, labels } = this;
    renderer.info.reset();
    this.shadow.update(renderer);
    if (!lens) { renderer.render(scene, camera); return; }
    const want = camera.position.distanceTo(this.orbit.target);
    this.focus = this.focus && !calm.matches ? this.focus + (want - this.focus) * Math.min(1, dt * 1.6) : want;
    camera.layers.set(0);
    this.lens.render(renderer, scene, camera, this.focus);
    // Labels stay sharp: they are type, not scenery.
    camera.layers.set(OVERLAY);
    labels.uniforms.uBehind.value = 1;
    scene.background = null;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = true;
    scene.background = VOID;
    labels.uniforms.uBehind.value = 0;
    camera.layers.set(0);
    camera.layers.enable(OVERLAY);
  }

  sizeLens() {
    const { width, height } = this.renderer.domElement;
    this.lens.setSize(width, height);
  }

  /** The flat page gives up its lens on a machine that cannot keep up. */
  watch(time) {
    const ms = time - (this.seen ?? time);
    this.seen = time;
    if (!this.lensOn || forceLens || ms <= 0 || ms > 1000 || document.hidden) return;
    this.slow = Math.max(0, this.slow + (ms > 34 ? ms : -ms));
    if (this.slow > 2000) this.lensOn = false;
  }

  head = new Vector3(0, 1.6, 0); // in rig space
  headQuat = new Quaternion();

  headYaw() { return new Euler().setFromQuaternion(this.headQuat, 'YXZ').y; }

  /** Set the detector down at a scale and stand the user in front of it. */
  place(name) {
    this.setWorld(name);
    const { stand, look } = PLACES[name];
    const want = Math.atan2(stand[0] - look[0], stand[2] - look[2]);
    this.rig.rotation.y = want - this.headYaw();
    this.rig.position.set(0, 0, 0);
    this.rig.updateMatrixWorld();
    const p = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    this.rig.position.set(stand[0] - p.x, 0, stand[2] - p.z);
    this.rig.updateMatrixWorld();
    if (this.panel.visible) this.placePanel();
    this.panel.draw();
  }

  setWorld(name) {
    const { scale, world } = PLACES[name];
    this.scaleName = name;
    this.moveWorld(new Matrix4().makeScale(scale, scale, scale).setPosition(...world));
  }

  moveWorld(m) {
    this.world.matrix.copy(m);
    this.world.matrixWorldNeedsUpdate = true;
    this.studio.follow(m);
  }

  walk(x, y, dt) {
    const yaw = this.rig.rotation.y + this.headYaw();
    this.rig.position.x += (x * Math.cos(yaw) + y * Math.sin(yaw)) * WALK * dt;
    this.rig.position.z += (-x * Math.sin(yaw) + y * Math.cos(yaw)) * WALK * dt;
    this.rig.updateMatrixWorld();
  }

  rise(v, dt) {
    this.rig.position.y += v * RISE * dt;
    this.rig.updateMatrixWorld();
  }

  /** Turn about the user's head, not about the middle of their room. */
  turn(angle) {
    const before = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    this.rig.rotation.y += angle;
    this.rig.updateMatrixWorld();
    const after = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    this.rig.position.x += before.x - after.x;
    this.rig.position.z += before.z - after.z;
    this.rig.updateMatrixWorld();
  }

  placePanel() {
    // Within reach of the eye, below and left of the view of the detector.
    const head = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    const yaw = this.rig.rotation.y + this.headYaw() + 0.6;
    this.panel.position.set(head.x - Math.sin(yaw) * 0.95, head.y - 0.22, head.z - Math.cos(yaw) * 0.95);
    this.panel.lookAt(head);
    this.panel.updateMatrixWorld();
  }

  // ── actions, shared by the page, the panel and the controllers ──────────

  get event() { return this.events[this.eventIndex]?.view.event; }
  get eventName() { return this.events[this.eventIndex]?.name ?? ''; }

  togglePanel(on = !this.panel.visible) {
    if (on && !this.panel.visible) { this.panel.visible = true; this.placePanel(); } else if (!on) this.panel.visible = false;
  }

  stepEvent(d) {
    if (!this.events.length) return;
    this.eventIndex = (this.eventIndex + d + this.events.length) % this.events.length;
    this.showCurrent();
  }

  showCurrent() {
    this.events.forEach((e, i) => { e.view.visible = this.showEvent && i === this.eventIndex; });
    this.events[this.eventIndex]?.view.play();
    const ev = this.event;
    $('event').textContent = ev
      ? `Event ${this.eventIndex + 1} of ${this.events.length} · ${ev.tracks} tracks · ${ev.hits.length} hits · ${ev.energy.toFixed(0)} GeV`
      : 'No event loaded';
    $('source').textContent = this.eventName;
    this.panel.draw();
  }

  toggleEvent() { this.showEvent = !this.showEvent; this.showCurrent(); }

  toggleGroup(i) {
    this.shown[i] = !this.shown[i];
    this.detector.setVisible(i, this.shown[i]);
    this.shadow.stale = true;
    this.panel.draw();
  }

  toggleLabels() { this.showLabels = !this.showLabels; this.setCut(this.cut); }

  setCut(deg) {
    this.cut = deg;
    this.detector.setCut(deg);
    this.shadow.stale = true;
    this.labels.setCut(deg);
    this.labels.visible = this.showLabels && deg > 0;
    $('cut').value = deg;
    $('cutval').textContent = `${deg}°`;
    this.panel.draw();
  }
}

const app = new App();
window.app = app; // for the test suite and the console
app.init().catch((e) => {
  console.error(e);
  $('status').textContent = '';
  app.fail(`The detector could not be loaded (${e.message}). Check the connection and reload.`);
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${BASE}vr/sw.js`).then(saveOffline).catch((e) => console.warn('offline copy unavailable', e));
}

/** Keep exactly the files this visit used, so the next one works offline. */
async function saveOffline() {
  await navigator.serviceWorker.ready;
  while (!document.body.dataset.ready) {
    if (document.body.dataset.error) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  const used = new Set([location.href.split(/[?#]/)[0], ...performance.getEntriesByType('resource').map((e) => e.name)]
    .filter((u) => u.startsWith(location.origin) && !u.endsWith('/sw.js')));
  const cache = await caches.open('maia-vr-1'); // the name in sw.js
  const have = new Set((await cache.keys()).map((r) => r.url));
  await cache.addAll([...used].filter((u) => !have.has(u)));
  for (const u of have) if (!used.has(u)) await cache.delete(u);
  document.body.dataset.offline = 'true';
}
