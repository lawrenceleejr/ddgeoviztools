// MAIA in the headset. Everything is loaded and on the GPU before a session can
// start, so the first frame the headset shows is already the detector.
import {
  WebGLRenderer, WebGLRenderTarget, Scene, Group, Color, Vector3, Euler, Quaternion,
  Matrix4, Spherical, TOUCH,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadDetector, Detector } from './detector.js';
import { EventView, parseEvent } from './event.js';
import { Labels } from './labels.js';
import { knock } from './haptics.js';
import { slider, fill } from './slider.js';
import { ease, MOVE } from './ease.js';
import { Pace } from './pace.js';
import { Panel } from './panel.js';
import { Guide } from './guide.js';
import { Inside, NEAREST, PINCH } from './inside.js';
import { Input } from './input.js';
import { FrameStats } from './stats.js';
import { light, skin, Shadow } from './light.js';
import { Bake } from './bake.js';
import { Studio } from './studio.js';
import { Lens, Still } from './lens.js';
import { Plate } from './plate.js';
import { Lattice, girth } from './lattice.js';
import { Solid } from './solid.js';
import { Clear } from './clear.js';
import { Beams } from './beams.js';
import { Bib } from './bib.js';
import { Soft } from './soft.js';
import { Run } from './run.js';
import { Eye } from './eye.js';
import { Music } from './music.js';
import { Options } from './options.js';
import { Tour, STOPS, UNDER } from './tour.js';
import { countVisit, countVisitor } from './count.js';
import { Kiosk } from './kiosk.js';
import { Ride } from './ride.js';
import { FLAT_FLOOR } from './seat.js';

// Apple Vision Pro: with hand tracking it asks for one more permission, and tells of the same pinch twice.
const SAFARI = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium/.test(navigator.userAgent);
const BASE = new URL('../', location.href).href; // the site may move to another address
const EVENTS = Array.from({ length: 10 }, (_, i) => `event_000${i}.json`);
const VOID = new Color('#0a0a0b');
const OVERLAY = 3; // layer of the labels, which the lens must not blur
const coarse = matchMedia('(pointer: coarse)');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const PULL = 1.3; // s, a long focus pull after a tap
// To something about as far away as what is sharp already it takes much less, down
// to a quarter of a second. From a third further or nearer it takes all its time.
const pullTime = (from, to) => 0.25 + (PULL - 0.25) * Math.min(1, Math.abs(Math.log(to / from)) / 0.3) ** 0.7;
const NEARLY = 0.25; // rad, how close to the beam counts as looking along it; the view of the tunnel is at 0.3
const HUNT = 0.5; // s more for a long pull, in which it makes sure of the focus
const BLIND = 2; // s with nothing sharp in view, before the focus goes back to the collision
const GIVE = 0.35; // how much the view turns with the hand that shows how, 1 being a real finger
const OPEN = { wait: 0.3, time: 0.55, rest: 0.35 }; // s: closed, being cut open, and before the collision
const THUMB = 150; // px that one finger moves to come 2.7 times closer
const AWAKE = 1; // s for which it goes on drawing after anything has happened
const DOZE = [0.08, 1]; // s from one drawing to the next when only the dust moves, and when nothing does
const MOST = 6e6; // pixels behind the lens. On a 5K screen all of them would take 1.2 GB, and nobody can tell
const STEP = (5 * Math.PI) / 180; // rad that an arrow key turns the view
const TIP = 7; // px, how far a fingertip reaches
const HOME = [13.6, 7.2, 10.2]; // the camera to begin with, m
const WALK = 2.5; // m/s
const RISE = 1.5;
const query = new URLSearchParams(location.search);
const embedded = query.has('embed'); // a small view inside someone else's page
const $ = (id) => document.getElementById(id);
const _v = new Vector3();
const _w = new Vector3();
const _s = new Spherical();
const _m = new Matrix4();

// Where the user stands, and how the detector is set down, for each scale.
// The detector's opening faces +x.
const PLACES = {
  life: { scale: 1, world: [0, 0, 0], stand: [9.5, 0, 4], look: [0, 0, 0] },
  // Low enough to look into, also for a child or someone sitting, and clear of the floor.
  table: { scale: 0.1, under: 0.55, between: [0.62, 1.0], stand: [1.35, 0, 0.5], look: [0, 0, 0] },
  // In the user's own room the upper half is off, and they look down on the cut from
  // `under` metres above it, sitting or standing. Near enough to lean over it without
  // a step, which could lead out of the space that the headset has been told is free.
  room: { scale: 0.1, under: UNDER, cut: 180, stand: [0.756, 0, 0.216], look: [0, 0, 0],
    // The menu past the left end of the model and above the cut, so neither hides the other.
    menu: [0.92, 0.95, 0.18] },
};

const SPIN = 1.3; // rad/s, how fast the stick turns the detector at most
const TURN = 1.9; // rad/s, the same for the user in VR
const SOFT = 0.12; // s, how softly it starts and stops
const BEHIND = [1.6, 0.87]; // m, and rad from where one looks, past which the menu was left behind
const ARRIVE = 2.5; // s from the first sight of the detector in a headset to the collision

class App {
  light = light;
  skin = skin; // for the icon

  async init() {
    const canvas = $('gl');
    try {
      this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
      if (!this.renderer.extensions.has('EXT_color_buffer_float') && !this.renderer.extensions.has('EXT_color_buffer_half_float')) throw new Error('no float targets');
    } catch (e) {
      console.error(e);
      this.fail('This browser cannot draw in 3D. Turn on hardware acceleration in its settings, or try another browser.');
      return;
    }
    this.renderer.info.autoReset = false; // one frame is several passes
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    // three.js gives the canvas its size back only after our own end of the session, and never the camera's angle.
    this.renderer.xr.addEventListener('sessionend', () => { this.resize(); this.sizeLens(); });
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.renderer.setAnimationLoop(null);
      this.renderer.xr.getSession()?.end().catch(() => {});
      this.fail('The graphics driver reset. Reload the page to continue.');
      setTimeout(() => this.startAgain(), 3000); // nobody may be there to do that
    });

    this.scene = new Scene();
    this.scene.background = VOID;
    this.camera = new Eye(40, 1, 0.05, 120);
    this.camera.position.set(13.6, 7.2, 10.2);
    this.camera.layers.enable(OVERLAY);
    this.rig = new Group();
    this.rig.add(this.camera);
    this.world = new Group();
    this.world.matrixAutoUpdate = false;
    this.scene.add(this.rig, this.world);

    // Some block fonts from the web. Then it is another typeface, and not no detector.
    const fonts = Promise.allSettled([['500 21px Inter'], ['400 19px "IBM Plex Mono"'], ['400 64px "STIX Two Math"', '𝜇']].map((f) => document.fonts.load(...f)));
    const examples = Promise.allSettled(EVENTS.map(async (name) => {
      const r = await fetch(`${BASE}vr/events/${name}`);
      if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
      return r.json();
    }));
    const model = await loadDetector(BASE, (f) => { $('status').textContent = `Loading ${Math.round(f * 100)} %`; });
    await Promise.race([fonts, new Promise((ok) => setTimeout(ok, 4000))]);
    // The collaboration's mark, for the panel. Nothing depends on it.
    const logo = document.querySelector('.title img');
    this.logo = await logo.decode().then(() => logo, () => null);
    this.detector = new Detector(model);
    this.groups = model.info.groups;
    this.shown = this.groups.map(() => true); // the parts that are chosen
    this.showDetector = true; // or none of them, whatever is chosen
    this.labels = new Labels(this.groups);
    this.labels.uniforms.uShow = this.detector.uniforms.uShow;
    this.labels.material.uniforms.uShow = this.detector.uniforms.uShow;
    this.labels.layers.set(OVERLAY);
    this.guide = new Guide();
    this.guide.layers.set(OVERLAY);
    this.scene.add(this.guide);
    this.shadow = new Shadow(this.detector);
    this.bake = new Bake(this.detector);
    this.lattice = new Lattice();
    this.beams = new Beams();
    this.bib = new Bib();
    this.soft = new Soft();
    this.world.add(this.detector, this.lattice, this.beams, this.bib, this.soft, this.labels);
    this.studio = new Studio(this.world);
    this.scene.add(this.studio);
    this.lens = new Lens();
    this.plate = new Plate(this.scene, this.world, [this.studio.floor, this.studio.dome, this.detector, this.lattice]);
    this.inside = new Inside(this, OVERLAY);

    this.events = [];
    this.eventIndex = 0;
    this.showEvent = true;
    this.showLabels = true;
    this.showLattice = true;
    this.cut = 90;
    this.scaleName = 'life';
    this.tour = new Tour(this, calm.matches);
    this.run = new Run(this);
    this.panel = new Panel(this);
    this.panel.visible = false;
    this.scene.add(this.panel);
    this.input = new Input(this, this.rig, `${BASE}vr/`);
    this.solid = new Solid(this);
    this.clear = new Clear(this);
    this.stats = new FrameStats();
    this.music = new Music(() => this.changed());
    this.music.hushed = embedded;

    for (const e of await examples) {
      try {
        if (e.status === 'rejected') throw e.reason;
        const view = new EventView(parseEvent(e.value));
        view.visible = false;
        this.world.add(view);
        this.events.push({ name: 'example', view });
      } catch (why) { console.error(why); }
    }
    this.examples = this.events;

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enableDamping = true;
    this.orbit.minDistance = NEAREST;
    if (!coarse.matches) this.orbit.zoomSpeed = 1.5; // it is a long way in
    this.orbit.maxDistance = 40;
    this.orbit.maxPolarAngle = 1.62;
    // Pinching moves the camera, never the page. iOS ignores the viewport tag.
    // Safari on a Mac says with the same events that two fingers pinch on the trackpad.
    let pinch = 1;
    for (const type of ['gesturestart', 'gesturechange']) {
      document.addEventListener(type, (e) => {
        e.preventDefault();
        if (navigator.maxTouchPoints || !(e.scale > 0)) return;
        if (type === 'gesturechange' && e.target === canvas) { this.hold(); this.zoom(Math.log(e.scale / pinch)); }
        pinch = e.scale;
      }, { passive: false });
    }
    // The camera drifts until someone takes hold of it.
    this.orbit.autoRotate = !calm.matches;
    this.orbit.autoRotateSpeed = 0.25;
    this.orbit.addEventListener('start', () => { this.hold(); this.grip = true; });
    this.orbit.addEventListener('end', () => { this.grip = false; });
    this.tapping(canvas);
    this.inside.listen(canvas);
    this.pinching(canvas);
    this.steering(canvas);
    addEventListener('pointerdown', () => { this.touched = true; }, { capture: true, once: true });
    for (const type of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'input']) addEventListener(type, () => { this.awake = AWAKE; }, { capture: true, passive: true });
    for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { this.keyed = type === 'keydown'; document.body.classList.toggle('pointing', !this.keyed); }, { capture: true, passive: true });
    this.options = new Options(this);
    this.setCut(90);
    this.setWorld('life');
    this.studio.setRoom(true, FLAT_FLOOR);
    this.lensOn = !query.has('nolens');
    this.steady = query.has('lens'); // as good as it can be, however long it takes
    this.fine = true;
    this.focus = calm.matches ? 0 : 4; // the opening focus pull starts here
    this.showCurrent();
    this.resize();
    addEventListener('resize', () => this.resize());
    // The row at the bottom gets higher when a name or an open sheet leaves it less room.
    new ResizeObserver(() => { if (!this.renderer.xr.isPresenting && this.foot()) this.makeRoom(); }).observe(document.querySelector('footer'));

    // Upload every buffer, texture and shader now: nothing may hitch later.
    for (const e of this.events) e.view.visible = true;
    this.beams.visible = this.bib.visible = this.soft.visible = true;
    this.guide.visible = coarse.matches;
    this.draw(this.lensOn);
    if (this.lensOn) await this.lens.distance(this.renderer, 0.5, 0.5, 0.01);
    this.lens.prepare(this.renderer);
    this.plate.look(this.camera, 1, 0);
    this.plate.rested = 1;
    if (this.lensOn) this.lens.render(this.renderer, this.scene, this.camera, this.focus, 1, this.plate);
    this.paces[1].relax();
    this.inside.on = true;
    this.inside.update(0);
    this.draw(this.lensOn);
    this.inside.on = false;
    this.focus = calm.matches ? 0 : 4;
    this.guide.visible = this.soft.visible = false;
    this.showCurrent();
    await this.page();

    this.last = 0;
    this.renderer.setAnimationLoop((t, frame) => this.frame(t, frame));
    $('status').textContent = '';
    document.body.dataset.ready = 'true';
    // Inside another page it makes the events of a run only once someone comes near the button.
    if (embedded) document.addEventListener('pointerover', () => this.run.prepare(), { once: true }); else this.run.prepare();
    countVisit();
    this.music.greet();
    if (query.has('kiosk') && !embedded) { this.kiosk = new Kiosk(this, { ...Object.fromEntries(query.get('kiosk').split(',').map((k) => [k, true])), eyes: SAFARI, count: () => countVisitor(BASE) }); this.resize(); }
    else if (query.has('ride') && !embedded) this.startRide();
    else if (query.has('tour') && !embedded) this.tour.start(); else this.open();
  }

  // ── flat page ────────────────────────────────────────────────────────────

  async page() {
    $('prev').onclick = () => this.stepEvent(-1);
    $('next').onclick = () => this.stepEvent(1);
    $('cut').oninput = (e) => this.setCut(Number(e.target.value));
    $('music').onclick = () => this.music.toggle();
    $('volume').oninput = (e) => this.music.set({ volume: Number(e.target.value) / 100 });
    slider($('cut'));
    slider($('volume'));
    $('file').onchange = (e) => this.openFiles([...e.target.files]).finally(() => { e.target.value = ''; });
    this.dropping();
    $('explore').onclick = () => this.tour.start();
    $('board').onclick = () => this.startRide();
    $('i-end').onclick = () => this.inside.leave();
    $('i-more').onclick = () => this.inside.more();
    $('t-back').onclick = () => this.tour.go(this.tour.i - 1);
    $('t-play').onclick = () => this.tour.play();
    $('t-next').onclick = () => this.tour.go(this.tour.i + 1);
    $('t-end').onclick = () => this.tour.end();
    $('t-inside').onclick = () => { this.tour.end(); this.inside.enter(); };
    $('r-inside').onclick = () => this.inside.enter();
    $('t-line').append(...STOPS.map((s, i) => {
      const b = document.createElement('button');
      b.title = s.name;
      b.setAttribute('aria-label', s.name);
      b.style.flexGrow = s.time;
      b.onclick = () => this.tour.go(i);
      b.append(document.createElement('i'));
      return b;
    }));
    document.addEventListener('visibilitychange', () => this.stayOn());
    addEventListener('keydown', (e) => {
      if (this.ride?.on) return; // it has keys of its own (seat.js)
      if (this.tour.on && !this.renderer.xr.isPresenting) {
        if (e.key === 'Escape' && !document.fullscreenElement) this.tour.end();
        if (e.key === ' ' && !e.target.matches?.('button')) { e.preventDefault(); this.tour.play(); }
      }
      if (this.run.on && !this.inside.on && !this.renderer.xr.isPresenting) {
        if (e.key === 'Escape' && !this.options.isOpen && !document.fullscreenElement) this.run.end();
        if (e.key === ' ' && !e.target.matches?.('button, input')) { e.preventDefault(); this.run.play(); }
      }
      if (e.key === 'Escape' && this.inside.on && !this.options.isOpen && !document.fullscreenElement) this.inside.leave();
      if (e.target.matches?.('input[type=range], textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
      const way = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key]; // the pages are what a presenter's remote sends
      if (way && !(this.options.isOpen && e.key.startsWith('Page'))) {
        if (e.key.startsWith('Page')) e.preventDefault();
        if (!e.repeat) this.stepEvent(way); // a key held down would flash many times a second
      }
    });
    // A browser that does not answer must not hold up the page: the signs then come later.
    await Promise.race([this.modes(), new Promise((ok) => setTimeout(ok, 1500))]);
    navigator.xr?.addEventListener?.('devicechange', () => { if (!this.renderer.xr.isPresenting) this.modes(); }); // one was plugged in, or switched on
    this.embed();
  }

  async modes() {
    // Both signs are always there: one that cannot be used is grey and struck out, and says what it needs.
    let headset = false;
    for (const [id, mode, needs] of [
      ['vr', 'immersive-vr', 'For VR, open this page in a VR headset.'],
      ['ar', 'immersive-ar', 'For AR, open this page in a headset that can show your room.'],
    ]) {
      const b = $(id);
      const ok = !(id === 'vr' && await handheld()) && !!await navigator.xr?.isSessionSupported(mode).catch(() => false);
      const name = `${id.toUpperCase()} mode${ok ? '' : ' (unavailable)'}`;
      headset ||= ok;
      b.classList.toggle('off', !ok);
      if (ok) b.querySelector('g').removeAttribute('mask'); else b.querySelector('g').setAttribute('mask', 'url(#cut-out)');
      b.setAttribute('aria-label', name);
      b.hidden = false;
      b.onclick = () => (ok ? this.start(mode) : this.need(needs));
      // Its name, while something points at it. A finger that touches has no use for that.
      const label = (on) => { $('mode').textContent = on ? name : ''; };
      b.onpointerenter = (e) => label(e.pointerType !== 'touch' || !e.buttons);
      b.onpointerleave = () => label(false);
      b.onfocus = () => label(b.matches(':focus-visible'));
      b.onblur = () => label(false);
    }
    if (headset && !this.gear) { // its own shaders, too
      this.warm();
      this.shadow.prepare(this.renderer);
      this.bake.prepare(this.renderer);
      for (const { view } of this.events) this.renderer.compile(view, this.camera, this.scene);
      this.gear = embedded ? Promise.resolve() : this.input.prepare();
    }
    if (this.kiosk) this.kiosk.tell();
  }

  /** A headset draws everything without the lens, which takes other shaders, and has things that the page
   *  does not. Drawing it all once gets them ready. It is never shown. */
  warm() {
    const { inside, input, events } = this;
    const all = [this.panel, this.run.chart, this.beams, this.bib, this.soft, inside.immerse.veil, ...input.hands.flatMap((h) => [h.ray, h.tips]), ...events.map((e) => e.view)];
    const was = all.map((o) => o.visible);
    const { on } = inside;
    for (const o of all) o.visible = true;
    for (inside.on of [false, true]) this.draw(false); // and the collision, which one goes into
    all.forEach((o, i) => { o.visible = was[i]; });
    inside.on = on;
    if (document.body.dataset.ready) this.draw(this.lensOn);
  }

  /** What is missing, for a few seconds. */
  need(text) {
    const say = $('needs');
    clearTimeout(this.needs);
    say.textContent = '';
    void say.offsetWidth; // so that it fades in again
    say.textContent = text;
    this.needs = setTimeout(() => { say.textContent = ''; }, 5000);
  }

  /** Full screen shows the whole page, options and all; an embed shrinks back. */
  embed() {
    const root = document.documentElement;
    const can = document.fullscreenEnabled;
    $('full').hidden = !can;
    $('reset').onclick = () => this.startOver();
    $('save').onclick = () => this.savePicture();
    $('full').onclick = $('bigger').onclick = () => this.fullScreen();
    if (!can) $('bigger').textContent = 'Open';
    document.addEventListener('fullscreenchange', () => {
      const on = !!document.fullscreenElement;
      $('full').setAttribute('aria-pressed', on);
      $('full').title = on ? 'Leave full screen (F)' : 'Full screen (F)';
      if (!embedded) return;
      if (!on) { this.options.toggle(false); this.inside.leave(true); } // a run goes on, as it has its buttons there
      root.classList.toggle('embed', !on);
      this.music.hush(!on);
      this.resize();
    });
    if (!embedded) return;
    // The page around it must keep scrolling: the wheel and an upward swipe are
    // its own. Pinching, and the wheel with Ctrl, still move the camera.
    document.addEventListener('wheel', (e) => { if (root.classList.contains('embed') && !e.ctrlKey) e.stopPropagation(); }, { capture: true });
    $('gl').style.touchAction = 'pan-y';
    new IntersectionObserver(([e]) => { this.onScreen = e.isIntersecting; }).observe($('gl'));
  }

  fullScreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.fullscreenEnabled) document.documentElement.requestFullscreen().catch((e) => console.warn(e));
    else open(new URL('./', location.href), '_blank', 'noopener'); // iPhones have no full screen for pages
  }

  onScreen = true;
  calm = calm;
  aperture = 1;

  /** The screen stays on, where the browser can do that, while something goes on by itself. */
  async stayOn() {
    const on = !document.hidden && !!(this.kiosk || this.ride?.on || (this.tour?.on && this.tour.playing) || (this.run?.on && this.run.playing));
    if (on === !!this.lock) return;
    if (!on) { const { lock } = this; this.lock = null; lock.release?.().catch(() => {}); return; }
    this.lock = {}; // it is asked for
    const lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (!this.lock) { lock?.release().catch(() => {}); return; }
    this.lock = lock ?? null;
    lock?.addEventListener('release', () => { if (this.lock === lock) this.lock = null; });
  }

  changed() {
    this.awake = AWAKE;
    this.stayOn();
    this.panel.draw();
    this.options?.sync();
    this.tellTour();
    if (!this.music) return;
    $('music').setAttribute('aria-pressed', this.music.wanted);
    $('volume').value = Math.round(this.music.volume * 100);
    fill($('volume'));
  }

  keyed = false; // the last thing touched was a key

  /** Where the keyboard goes on when what it was on has gone. */
  refocus(id) {
    const { activeElement: on } = document;
    if (on !== document.body && !on?.getClientRects().length) $(id).focus({ preventScroll: true, focusVisible: this.keyed });
  }

  /** A physics run begins or ends. */
  running(on) {
    document.body.classList.toggle('running', on);
    $('run').hidden = $('r-counts').hidden = !on;
    if (on && this.renderer.xr.isPresenting) this.togglePanel(true);
    this.resize();
    this.changed();
    this.refocus(on ? 'r-head' : 'physics');
  }

  // ── tour ─────────────────────────────────────────────────────────────────

  /** The tour's words, on the page. */
  tellTour() {
    if (!this.tour.on) return;
    const { i, stop, playing } = this.tour;
    $('t-play').textContent = playing ? 'Pause' : 'Play';
    $('t-back').disabled = i === 0;
    $('t-next').disabled = i === STOPS.length - 1; // from there, End tour
    $('t-inside').hidden = i < STOPS.length - 1 || !this.events.length;
    if (this.told === i) return;
    this.told = i;
    $('t-head').textContent = stop.name;
    $('t-text').textContent = stop.text;
    $('t-facts').replaceChildren(...this.tourFacts().flatMap(([k, v]) => ['dt', 'dd'].map((tag, n) => Object.assign(document.createElement(tag), { textContent: n ? v : k }))));
    [...$('t-line').children].forEach((b, n) => {
      b.firstChild.style.transform = `scaleX(${n < i ? 1 : 0})`;
      if (n === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
  }

  tourFacts() {
    const { stop } = this.tour;
    const ev = this.event;
    return stop.event && ev && !stop.facts.length ? [['Tracks', String(ev.tracks)], ['Hits', String(ev.hits.length)], ['Energy', `${ev.energy.toFixed(0)} GeV`]] : stop.facts;
  }

  /** The tour begins or ends. */
  touring(on) {
    document.body.classList.toggle('touring', on);
    $('tour').hidden = !on;
    this.told = -1;
    this.labels.visible = !on && this.showLabels && this.cut > 0;
    const xr = this.renderer.xr.isPresenting;
    if (on) {
      if (xr) this.togglePanel(true);
      this.studio.setPit(false);
    } else {
      this.studio.setPit(true);
      this.tourScene(1, 0, true);
      if (xr) this.place(this.scaleName);
      else { this.orbit.minDistance = NEAREST; this.view(HOME); this.orbit.autoRotate = this.tour.saved.spin && !calm.matches; this.held = false; }
    }
    this.resize();
    this.changed();
    this.refocus(on ? 't-head' : 'explore');
  }

  /** The surroundings: the magnets come and go, and the floor makes room for the pieces. */
  tourScene(magnets, dt, now) {
    const { there } = this.lattice;
    const k = now ? 1 : 1 - Math.exp(-dt * 2.5);
    there.value += (magnets - there.value) * k;
    if (Math.abs(magnets - there.value) < 0.01) there.value = magnets;
    const xr = this.renderer.xr.isPresenting;
    const room = !xr || !!this.scene.background;
    this.lattice.visible = this.showLattice && there.value > 0.01 && room;
    if (xr) return;
    const y = this.tour.on && !this.tour.stop.event ? FLAT_FLOOR - 1.9 : FLAT_FLOOR;
    this.studio.floor.position.y += (y - this.studio.floor.position.y) * k;
    if (this.tour.on) this.labels.visible = !!this.tour.stop.event && this.showLabels && this.tour.t > 1;
  }

  /** Move the camera to see `size` (half width, half height, m) around `at`. */
  fly(size, at, [azimuth, elevation], time, least = 0) {
    const [right, below, above] = this.options.covered;
    const w = innerWidth - Math.abs(right);
    const h = innerHeight - below - above;
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    const [az, el] = [(azimuth * Math.PI) / 180, (elevation * Math.PI) / 180];
    // The near end of a long thing is what has to fit.
    const near = Math.abs(size[0] * Math.cos(az)) * Math.cos(el);
    const far = Math.max((size[0] * Math.sin(az) * innerHeight) / w, (size[1] * innerHeight) / h) / tan * 1.06 + Math.max(near, size[1] * 0.6);
    _s.set(Math.max(far, least), Math.PI / 2 - el, az);
    this.glideTo(_s, _v.fromArray(at), time);
  }

  // ── camera ───────────────────────────────────────────────────────────────

  subject = null; // the point tapped, in metres, or null for the middle of the view
  pull = 1; // how far a focus pull has come, 0..1
  pullFrom = 0;
  pullTime = PULL;
  asked = 0; // how often
  arrive = 1; // the share of that time until it is there, before it makes sure
  hunt = 0; // how much it does so, 0..1

  /** The view by keyboard, for whoever has come to it with Tab. After a click on it the arrows still change the event. */
  steering(canvas) {
    let away = false; // to another window: then it is as it was on the way back
    canvas.addEventListener('focus', () => { if (!away) canvas.classList.toggle('steer', this.keyed); away = false; });
    canvas.addEventListener('blur', () => { away = document.activeElement === canvas; if (!away) canvas.classList.remove('steer'); });
    canvas.addEventListener('pointerdown', () => canvas.classList.remove('steer'));
    canvas.addEventListener('keydown', (e) => {
      if (!canvas.classList.contains('steer') || this.ride?.on || e.metaKey || e.ctrlKey || e.altKey || this.renderer.xr.isPresenting) return;
      const turn = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      const closer = { '+': 1, '=': 1, '-': -1, _: -1 }[e.key];
      if (!turn && !closer) return;
      e.preventDefault();
      e.stopPropagation();
      this.hold();
      if (closer) { this.zoom(0.15 * closer); return; }
      const { orbit, camera } = this;
      _s.setFromVector3(_v.copy(camera.position).sub(orbit.target));
      _s.theta += turn[0] * STEP;
      _s.phi = Math.min(orbit.maxPolarAngle, Math.max(orbit.minPolarAngle, _s.phi + turn[1] * STEP));
      camera.position.setFromSpherical(_s.makeSafe()).add(orbit.target);
    });
  }

  /** Two fingers move the camera wherever they come down, on a button too. */
  pinching(canvas) {
    const free = new Set(); // fingers on the picture
    const held = new Map(); // and on something that can be pressed
    let pinched = false;
    const sliding = 250; // ms after which a slider keeps its finger
    const give = ({ e, at, input, value }) => {
      if (input && performance.now() - at > sliding) return;
      held.delete(e.pointerId);
      const { pointerId, pointerType, isPrimary, clientX, clientY } = e;
      canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId, pointerType, isPrimary, clientX, clientY, button: 0, buttons: 1 }));
      canvas.setPointerCapture(pointerId);
      if (input && input.value !== value) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }
      free.add(pointerId);
      pinched = true;
    };
    addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch') return;
      if (!free.size && !held.size) pinched = false;
      if (e.target === canvas) { for (const h of [...held.values()]) give(h); free.add(e.pointerId); return; }
      if (!e.target.closest?.('header, footer, #tour, #run, #inside')) return;
      const input = e.target.matches('input') ? e.target : null;
      held.set(e.pointerId, { e, at: performance.now(), input, value: input?.value });
      if (free.size + held.size > 1) for (const h of [...held.values()]) give(h);
    }, true);
    addEventListener('pointermove', (e) => { const h = held.get(e.pointerId); if (h) h.e = e; }, true);
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => { free.delete(e.pointerId); held.delete(e.pointerId); }, true);
    // Then the button was not pressed.
    addEventListener('click', (e) => { if (pinched && e.detail) { e.preventDefault(); e.stopPropagation(); } pinched = false; }, true);
  }

  /** A tap that is not a drag or a pinch chooses what is sharp. A touch right after it, held
   *  and moved up or down, zooms with one finger, as maps do. */
  tapping(canvas) {
    const down = new Set();
    let from = null;
    let last = null; // the tap before
    const again = (e) => last && e.pointerType === 'touch' && !down.size && e.timeStamp - last.t < 300 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40;
    const { touches } = this.orbit;
    addEventListener('pointerdown', (e) => { if (e.target === canvas && again(e)) touches.ONE = null; }, true); // then the finger does not turn the view
    canvas.addEventListener('pointerdown', (e) => {
      touches.ONE = TOUCH.ROTATE;
      this.thumb = again(e) ? { id: e.pointerId, y: e.clientY, was: last.was } : null; // a second finger makes it a pinch
      last = null;
      down.add(e.pointerId);
      from = down.size === 1 && e.button === 0 ? { x: e.clientX, y: e.clientY, t: e.timeStamp } : null;
    });
    canvas.addEventListener('pointermove', (e) => {
      const { thumb } = this;
      if (thumb?.id !== e.pointerId) return;
      const by = e.clientY - thumb.y;
      if (!thumb.on) {
        if (Math.abs(by) < 6) return;
        thumb.on = this.grip = true;
        from = null;
        this.hold();
        // The tap was not about the focus.
        this.tap = null;
        this.asked++;
        if (this.subject !== thumb.was) { this.pullTo(thumb.was); this.marking?.cancel(); }
      } else this.zoom((by * this.nearer) / THUMB);
      thumb.y = e.clientY;
    });
    const up = (e) => { down.delete(e.pointerId); if (this.thumb?.id === e.pointerId) { this.thumb = null; this.grip = false; } };
    canvas.addEventListener('pointerup', (e) => {
      up(e);
      if (from && e.timeStamp - from.t < 400 && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 10) {
        last = { x: e.clientX, y: e.clientY, t: e.timeStamp, was: this.subject };
        if (this.lensOn) this.tap = { x: e.clientX, y: e.clientY };
      }
      from = null;
    });
    canvas.addEventListener('pointercancel', (e) => { up(e); from = last = null; });
  }

  nearer = /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? -1 : 1; // the way that brings the map closer: up in Apple's, down in others

  /** Closer by `k`, as a logarithm, or further away. At the closest it pushes, like a pinch. */
  zoom(k) {
    const { orbit, camera } = this;
    this.inside.pushed(k / PINCH);
    if (!orbit.enableZoom) return;
    const d = Math.min(orbit.maxDistance, Math.max(orbit.minDistance, orbit.getDistance() * Math.exp(-k)));
    camera.position.sub(orbit.target).setLength(d).add(orbit.target);
  }

  /** Pull the focus to what is under the tap; past everything, back to the middle. */
  async focusOn({ x, y }) {
    this.tap = null;
    const mine = ++this.asked;
    const { camera } = this;
    const [u, v] = [x / innerWidth, 1 - y / innerHeight];
    const [m, place] = [camera.projectionMatrix.elements.slice(), camera.matrixWorld.clone()];
    const glide = this.glide;
    const z = await this.lens.distance(this.renderer, u, v, TIP / innerHeight).catch(() => NaN);
    if (Number.isNaN(z) || this.glide !== glide || this.asked !== mine) return; // the camera was sent elsewhere meanwhile, or it was no tap
    const w = m[15] - z * m[11];
    this.pullTo(Number.isFinite(z) ? new Vector3(((2 * u - 1) * w + m[8] * z - m[12]) / m[0], ((2 * v - 1) * w + m[9] * z - m[13]) / m[5], -z).applyMatrix4(place) : null);
  }

  /** Move the focus to a point, or to the middle of the view. */
  pullTo(subject) {
    const { camera } = this;
    this.subject = subject;
    const to = subject ? _v.copy(subject).sub(camera.position).dot(camera.getWorldDirection(_w)) : camera.position.distanceTo(this.orbit.target);
    const far = Math.min(1, Math.abs(Math.log(to / this.focus)) / 0.3);
    const main = pullTime(this.focus, to);
    this.hunt = calm.matches ? 0 : far;
    this.pullFrom = this.focus;
    this.pullTime = main + HUNT * this.hunt;
    this.arrive = main / this.pullTime;
    this.pull = 0;
    this.square();
  }

  blind = 0; // s for which nothing in view has been sharp
  sharp = 1; // the share of the view that is, when last measured

  /** Like the autofocus of a camera: with nothing sharp for two seconds, back to the collision. */
  async autofocus(dt) {
    const busy = this.ride?.on || this.pull < 1 || this.glide || this.tour.on || this.inside.on || this.opening;
    this.blind = !busy && this.sharp < 0.003 ? this.blind + dt : 0;
    if (busy) { this.sharp = 1; return; }
    if (this.blind > BLIND) {
      const { camera } = this;
      const to = -camera.position.dot(camera.getWorldDirection(_w));
      this.blind = 0;
      this.sharp = 1;
      if (to > 0.1 && Math.abs(Math.log(to / this.focus)) > 0.03) this.pullTo(new Vector3());
      return;
    }
    this.surveyed = (this.surveyed ?? 0) + dt;
    if (this.surveyed < 0.4 || this.surveying) return;
    this.surveyed = 0;
    this.surveying = true;
    const { pullFrom } = this;
    const share = await this.lens.sharpness(this.renderer, this.camera).catch(() => 1);
    this.surveying = false;
    if (this.pull === 1 && pullFrom === this.pullFrom) this.sharp = share;
  }

  /** Mark what the focus is moving to, until it is there. */
  square() {
    this.marking?.cancel();
    if (!this.subject) return;
    $('focus').hidden = false;
    const small = { transform: 'scale(1)', opacity: 1 };
    this.marking = $('focus').firstChild.animate([
      { transform: calm.matches ? 'scale(1)' : 'scale(1.5)', opacity: 0, easing: 'ease-out' },
      { ...small, offset: 0.14 }, { ...small, offset: 0.82 }, { ...small, opacity: 0 },
    ], (0.45 + 1.12 * this.pullTime) * 1000);
    const mine = this.marking;
    mine.onfinish = mine.oncancel = () => { if (this.marking === mine) $('focus').hidden = true; };
    this.markAt();
  }

  /** The square stays on its spot while the camera moves. */
  markAt() {
    if ($('focus').hidden) return;
    if (!this.subject) { this.marking.cancel(); return; }
    _v.copy(this.subject).project(this.camera);
    $('focus').style.transform = `translate(${((_v.x + 1) / 2) * innerWidth}px, ${((1 - _v.y) / 2) * innerHeight}px)`;
  }

  /** Someone has taken the camera. */
  hold() { this.tour?.play(false); this.orbit.autoRotate = false; this.held = true; this.glide = null; this.options.sync(); }

  /** Move the camera to look at the collision from `at`, without a cut. */
  view(at) {
    this.inside.leave(true);
    if (this.opening) this.setCut(90);
    this.hold();
    const to = new Spherical().setFromVector3(_v.fromArray(at));
    to.radius = Math.max(to.radius, to.radius > 10 ? this.fitting() : 0);
    this.glideTo(to, _v.set(0, 0, 0), 0.9);
    this.xy = !at[0] && !at[1];
    if (this.xy && !this.apart) this.wedge = this.cut; // it closes for the whole section, and opens again after
  }

  /** Back to where the camera began, or to the view of this stop of the tour. */
  /** The button and the key: the camera, or in kiosk mode the whole show. */
  startOver() { if (this.kiosk) this.kiosk.show(); else if (this.ride?.on) this.ride.start(); else this.resetCamera(); }

  /** The ride, once, for whoever is here. */
  startRide() {
    this.ride ??= new Ride(this);
    if (this.opening) this.setCut(90);
    this.ride.save();
    this.ride.end();
    this.afresh();
    this.ride.start();
  }

  /** Everything there is, as one finds it. `go`: with the physics run that is on. */
  afresh(go = false) {
    const xr = this.renderer.xr.isPresenting;
    this.options.toggle(false);
    this.tour.end();
    if (!go) this.run.end();
    this.inside.leave(true);
    this.leaveAxis();
    this.backToExamples();
    this.choose(this.groups.map(() => true));
    this.showLabels = this.showEvent = true;
    if (!this.showLattice) this.toggleLattice(true);
    this.lattice.visible = !this.roomy;
    this.setCut(this.usualCut);
    this.eventIndex = 0;
    this.spots = {};
    if (xr) this.place(this.roomy ? 'table' : 'life'); else this.resetCamera();
    this.showCurrent();
  }


  resetCamera() {
    if (this.tour.on) { this.tour.look(); return; }
    this.view(HOME);
    this.held = false;
    this.orbit.autoRotate = !calm.matches;
    this.options.sync();
  }

  glideTo(at, target, time) {
    this.subject = null;
    this.xy = false;
    // Spin left over from a swipe would carry the camera past where it is sent.
    this.orbit.enableDamping = false;
    this.orbit.update(0);
    this.orbit.enableDamping = true;
    const to = at.clone();
    const end = target.clone();
    const from = new Spherical().setFromVector3(_v.copy(this.camera.position).sub(this.orbit.target));
    to.theta = from.theta + Math.atan2(Math.sin(to.theta - from.theta), Math.cos(to.theta - from.theta)); // the short way round
    this.glide = { t: calm.matches || !time ? 1 : 0, time, from, to, target: this.orbit.target.clone(), end };
  }

  stepGlide(dt) {
    const g = this.glide;
    g.t = Math.min(1, g.t + dt / (g.time || 1));
    const k = g.t * g.t * (3 - 2 * g.t);
    const mix = (a, b) => a + (b - a) * k;
    this.orbit.target.lerpVectors(g.target, g.end, k);
    _s.set(g.from.radius * (g.to.radius / g.from.radius) ** k, mix(g.from.phi, g.to.phi), mix(g.from.theta, g.to.theta)).makeSafe();
    this.camera.position.setFromSpherical(_s).add(this.orbit.target);
    if (g.t === 1) this.glide = null;
  }

  xy = false; // the view along the beam: parallel, with nothing in front of the barrel
  apart = 0; // how far it has come, 0..1
  wedge = 0; // the cutaway to go back to; 0 once someone has chosen another

  stepAxis(dt) {
    const { orbit } = this;
    _v.copy(this.camera.position).sub(orbit.target);
    const off = Math.atan2(Math.hypot(_v.x, _v.y), Math.abs(_v.z)); // from the beam, on either side
    if (this.xy && !this.glide && off > 0.02) this.xy = false; // turned away
    if (this.inside.on || this.tour.on) this.xy = false;
    this.lineUp(off, dt);
    const to = this.xy ? 1 : 0;
    if (!to && !this.apart) return;
    const step = calm.matches || this.inside.on || !dt ? 1 : dt / 0.9;
    this.apart += Math.min(step, Math.max(-step, to - this.apart));
    this.flatten(this.apart * this.apart * (3 - 2 * this.apart), orbit.getDistance());
    if (!this.apart) this.wedge = 0;
  }

  grip = false; // a hand is on the camera
  lined = 0; // s for which the camera has been nearly along the beam
  strayed = Infinity; // rad, how far it has been from there since the last time

  /** A camera left nearly along the beam goes all the way. Turned away from there it
   *  is let go, and only tried again once it has been somewhere else or is on its way back. */
  lineUp(off, dt) {
    this.strayed = this.xy ? 0 : Math.max(this.strayed, off);
    const again = this.strayed > NEARLY || (this.strayed > 0.05 && off < 0.6 * this.strayed);
    const { orbit } = this;
    const busy = this.xy || this.glide || this.opening || this.inside.on || this.tour.on || orbit.autoRotate;
    const within = this.inMachine();
    if (!within) this.wasOut = true;
    if (this.xy) this.wasOut = false;
    const { x, y, z } = orbit.target;
    if (within && this.wasOut && !busy) this.lined += 2.5 * dt; // there is no doubt about that one, so it takes less long
    else this.lined = !busy && again && off < NEARLY && orbit.getDistance() > 3 ? this.lined + dt : 0;
    if (this.lined < 1 || this.grip) return;
    const lost = Math.abs(z) > 3; // looking at something in the tunnel: come back to the detector
    this.glideTo(new Spherical(lost ? this.fitting() : orbit.getDistance(), Math.PI / 2, this.camera.position.z > orbit.target.z ? 0 : Math.PI), within || lost ? new Vector3() : new Vector3(x, y, 0), 0.6);
    this.xy = true;
    if (!this.apart) this.wedge = this.cut;
  }

  wasOut = true; // the camera has been outside the machine since the last time

  /** Is the camera inside the magnets, with the point where they vanish in the picture? */
  inMachine() {
    const { camera, lattice, orbit } = this;
    const { x, y, z } = camera.position;
    if (!lattice.visible || Math.hypot(x, y) > girth(z)) return false;
    _v.set(0, 0, Math.sign(orbit.target.z - z)).transformDirection(camera.matrixWorldInverse);
    const m = camera.projectionMatrix.elements;
    return _v.z < 0 && Math.abs((m[0] * _v.x + m[8] * _v.z) / _v.z) < 1 && Math.abs((m[5] * _v.y + m[9] * _v.z) / _v.z) < 1;
  }

  /** Back to the solid detector at once. */
  leaveAxis() {
    this.xy = false;
    this.apart = 0;
    this.flatten(0);
    this.wedge = 0;
  }

  flatten(k, reach = 18) {
    const { camera, detector, labels } = this;
    const { uEnds } = light;
    const open = (x) => Math.ceil(x * detector.info.sectors);
    if (open(k) !== open(uEnds.value)) this.shadow.stale = true;
    uEnds.value = k;
    const cut = this.wedge && Math.round((this.wedge * (1 - k)) / 15) * 15;
    if (this.wedge && cut !== this.cut) this.cutTo(cut);
    if (labels.axis !== Math.round(k)) { labels.axis = Math.round(k); this.nameParts(); }
    if (camera.flat === k && camera.reach === reach) return;
    camera.flat = k;
    camera.reach = reach;
    camera.updateProjectionMatrix();
  }

  nameParts() { this.labels.visible = this.showLabels && this.showDetector && (this.cut > 0 || this.labels.axis > 0) && !this.tour?.on; }

  setLens(on) { this.lensOn = on; this.changed(); }
  setFine(on) { this.fine = on; this.sizeLens(); this.changed(); }
  setHaze(on) { this.studio.haze = on; this.studio.setRoom(true, FLAT_FLOOR); this.changed(); }

  /** The view as a file, with the logo and the title small in a corner. */
  async savePicture() {
    if (this.saving) return;
    const from = performance.now();
    this.saving = true;
    $('save').classList.add('busy');
    try {
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); // show it is working
      const picture = this.still(from);
      this.sign(picture.getContext('2d'), picture.width, picture.height);
      const name = this.showEvent ? `MAIA event ${this.eventIndex + 1}.jpg` : 'MAIA.jpg';
      // Not toBlob: it waits for the page to be idle, for up to a second. And not a
      // PNG, which takes four times as long.
      const data = atob(picture.toDataURL('image/jpeg', 0.98).split(',')[1]);
      const file = new File([Uint8Array.from(data, (c) => c.charCodeAt(0))], name, { type: 'image/jpeg' });
      this.finishing = Math.min(200, ((performance.now() - this.drawn) * 1e6) / (picture.width * picture.height));
      this.hand(file); // not awaited: a share sheet can stay open
    } finally {
      this.saving = false;
      $('save').classList.remove('busy');
    }
  }

  // A picture takes under a second from the tap to the file, whatever the machine: a
  // fast one draws more views, up to `most`, and a slow one, which cannot draw even the
  // `views` that make a clean picture, draws fewer pixels. A phone has less memory.
  stills = { ...(coarse.matches ? { short: 1440, long: 2880 } : { short: 2160, long: 3840 }), budget: 850, views: 24, most: 96 };
  finishing = 40; // ms per million pixels, to turn a drawing into a file; measured each time

  /** The view as it is now, drawn apart from the screen with more pixels and more care. */
  still(from = performance.now()) {
    const { renderer, stage: scene, camera, focus } = this;
    const { width: w0, height: h0 } = renderer.domElement;
    const { short, long, budget, views, most: cap } = this.stills;
    const most = Math.min(renderer.capabilities.maxTextureSize, 8192) / Math.max(w0, h0);
    let k = Math.min(most, Math.max(1, Math.min(short / Math.min(w0, h0), long / Math.max(w0, h0))));
    if (this.lensOn && this.affordable) k = Math.min(k, Math.max(1, Math.sqrt(this.affordable / (w0 * h0))));
    let w, h, lens, out, under;
    const size = () => { w = Math.round(w0 * k); h = Math.round(h0 * k); };
    size();
    const at = camera.position.clone();
    const [sx, sy] = this.shift;
    const guide = this.guide.visible;
    this.guide.visible = false;
    const [lit, clear] = [light.uFine.value, this.studio.clear];
    light.uFine.value = this.fine ? 1 : 0;
    this.studio.breathe(0);
    try {
      this.shadow.update(renderer);
      this.labels.uniforms.uFlat.value = 1;
      this.labels.uniforms.uInk.value = 0;
      if (this.lensOn) {
        const open = this.aperture * (1 - this.apart) * 0.8; // no zone of true sharpness here, so a smaller opening
        const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        const tan = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
        const radius = 0.056 * open * tan * focus; // the blur that the lens on the screen has
        const css = innerHeight / (2 * tan * focus); // pixels of the page per metre in focus
        const aim = (x, y, dx, dy) => {
          const px = innerHeight / h;
          camera.position.copy(at).addScaledVector(right, x * radius).addScaledVector(up, y * radius);
          this.rig.updateMatrixWorld();
          camera.setViewOffset(innerWidth, innerHeight, sx - x * radius * css + dx * px, sy + y * radius * css + dy * px, innerWidth, innerHeight);
        };
        const shot = { renderer, scene, camera, focus, open, aim };
        camera.layers.set(0);
        // Time goes with the number of pixels. The glow, the print and the labels take as
        // long as about three views. How many pixels fit is kept for the next picture.
        const left = () => budget - (performance.now() - from);
        const file = () => (this.finishing * w * h) / 1e6;
        lens = new Still(w, h, h0);
        let ms = lens.time(shot);
        const share = Math.max(0, left()) / (ms * (views + 3) + file());
        this.affordable = w * h * share;
        if (share < 1 && k > 1) {
          const was = w * h;
          k = Math.max(1, k * Math.sqrt(share));
          size();
          ms *= (w * h) / was;
          lens.dispose();
          lens = new Still(w, h, h0);
          lens.frame(shot);
        }
        this.exposures = Math.round(Math.min(cap, Math.max(Math.min(8, views), (left() - file()) / ms - 3)));
        under = new WebGLRenderTarget(w, h, { depthBuffer: false });
        lens.expose(shot, this.exposures, under);
        camera.position.copy(at);
        this.rig.updateMatrixWorld();
        this.unshift();
        camera.layers.set(OVERLAY);
        // The labels go over it in one go: in a headset's browser three.js throws away
        // what is in a target with smoothed edges after each time it is drawn to.
        scene.background = under.texture;
      }
      out = new WebGLRenderTarget(w, h, { samples: 4 });
      renderer.setRenderTarget(out);
      renderer.render(scene, camera);
    } finally {
      renderer.setRenderTarget(null);
      scene.background = VOID;
      this.labels.uniforms.uInk.value = 1;
      under?.dispose();
      camera.position.copy(at);
      this.unshift();
      camera.layers.set(0);
      camera.layers.enable(OVERLAY);
      lens?.dispose();
      this.guide.visible = guide;
      light.uFine.value = lit;
      this.studio.breathe(clear);
    }
    // The first pixel waits until all is drawn; the rest is the start of making the file.
    const pixels = new Uint8Array(w * h * 4);
    renderer.readRenderTargetPixels(out, 0, 0, 1, 1, pixels);
    this.drawn = performance.now();
    renderer.readRenderTargetPixels(out, 0, 0, w, h, pixels);
    out.dispose();
    const picture = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const image = new ImageData(w, h);
    const row = w * 4;
    for (let y = 0; y < h; y++) image.data.set(pixels.subarray((h - 1 - y) * row, (h - y) * row), y * row); // it starts at the bottom
    picture.getContext('2d').putImageData(image, 0, 0);
    return picture;
  }

  /** The camera's view as the page has it, moved over for an open sheet or not. */
  unshift() {
    const [x, y] = this.shift;
    if (x || y) this.camera.setViewOffset(innerWidth, innerHeight, x, y, innerWidth, innerHeight);
    else this.camera.clearViewOffset();
  }

  /** Give a file away: by the share sheet on a phone, which can also save it to the photos, or as a download. */
  async hand(file) {
    if (coarse.matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) {
        // Closed without a choice, or open already. Anything else: download it after all.
        if (e.name === 'AbortError' || e.name === 'InvalidStateError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  /** The heading of the page at about half its size, at the bottom left. */
  sign(c, w, h) {
    const unit = Math.min(w, h) / 100;
    const logo = document.querySelector('.title img');
    const [tall, x] = [5.6 * unit, 3.2 * unit];
    const wide = (tall * logo.naturalWidth) / logo.naturalHeight;
    const y = h - x - tall;
    // Halved until it is nearly small enough: shrunk in one step, its thin rings break up.
    let mark = logo;
    let [mw, mh] = [logo.naturalWidth, logo.naturalHeight];
    while (mh > 2 * tall) {
      const half = Object.assign(document.createElement('canvas'), { width: Math.ceil(mw / 2), height: Math.ceil(mh / 2) });
      half.getContext('2d').drawImage(mark, 0, 0, mw, mh, 0, 0, half.width, half.height);
      [mark, mw, mh] = [half, half.width, half.height];
    }
    c.imageSmoothingQuality = 'high';
    c.drawImage(mark, x, y, wide, tall);
    c.fillStyle = '#f5eee6';
    c.textBaseline = 'middle';
    let at = x + wide + 1.6 * unit;
    for (const [font, words] of [['italic 700', 'MAIA'], ['300', ' Detector Concept']]) {
      c.font = `${font} ${2.9 * unit}px 'Inter Tight', Inter, sans-serif`;
      c.fillText(words, at, y + tall * 0.44); // level with the rings, as on the page
      at += c.measureText(words).width;
    }
  }

  async openFiles(files) {
    const added = [];
    const bad = [];
    for (const f of files) {
      try {
        const kind = /\.root$/i.test(f.name) ? 'ROOT' : /\.s?lcio$/i.test(f.name) ? 'LCIO' : '';
        if (kind) throw new Error(`${kind} files have to be converted to JSON first. The options explain how.`);
        added.push({ name: f.name, view: new EventView(parseEvent(JSON.parse(await f.text()))) });
      } catch (e) {
        bad.push(`${f.name}: ${e instanceof SyntaxError ? 'not valid JSON' : e.message}`);
      }
    }
    $('bad').textContent = bad.join(' ');
    if (bad.length) { this.options.toggle(true); $('bad').scrollIntoView({ block: 'nearest' }); } // a file can be dropped with the options closed
    if (added.length) this.takeEvents(added);
  }

  /** These in place of those there are. The examples are kept, to go back to. */
  takeEvents(events) {
    this.run.end();
    const { events: was, eventIndex } = this;
    for (const e of was) e.view.visible = false;
    const own = (list) => list !== this.examples;
    if (own(events)) for (const e of events) this.world.add(e.view);
    let gone = was;
    try {
      [this.events, this.eventIndex] = [events, 0];
      this.showCurrent();
    } catch (e) { // then the events from before stay
      console.error(e);
      $('bad').textContent = `${events[0].name}: ${e.message}`;
      [this.events, this.eventIndex, gone] = [was, eventIndex, events];
      this.showCurrent();
    }
    if (own(gone)) for (const e of gone) { this.world.remove(e.view); e.view.dispose(); }
  }

  backToExamples() {
    if (this.events === this.examples) return;
    const on = document.activeElement === $('examples'); // which is gone then
    this.takeEvents(this.examples);
    if (on) $('replay').focus({ preventScroll: true, focusVisible: this.keyed });
  }

  /** Files can also be dropped on the page. Never does it go to the file instead. */
  dropping() {
    for (const type of ['dragover', 'drop']) {
      addEventListener(type, (e) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        e.preventDefault();
        const takes = !this.kiosk && !this.ride?.on && !this.renderer.xr.isPresenting && !document.documentElement.classList.contains('embed');
        e.dataTransfer.dropEffect = takes ? 'copy' : 'none';
        if (type === 'dragover' || !takes || !e.dataTransfer.files.length) return;
        this.tour.end();
        this.openFiles([...e.dataTransfer.files]);
      });
    }
  }

  fail(message) {
    $('status').textContent = '';
    $('error').textContent = message;
    document.body.dataset.error = 'true';
  }

  /** Load the page again. Once a minute at most, or it could go on for ever. */
  startAgain() {
    if (document.hidden) { document.addEventListener('visibilitychange', () => this.startAgain(), { once: true }); return; }
    try {
      if (Date.now() - Number(sessionStorage.getItem('reset') ?? 0) < 60000) return;
      sessionStorage.setItem('reset', Date.now());
    } catch { return; }
    location.reload();
  }

  /** The name of the event stays on one line. On a phone a long one is set a little smaller. */
  fitName() {
    const e = $('event');
    e.style.fontSize = '';
    if (!e.clientWidth || e.scrollWidth <= e.clientWidth) return;
    let size = (16 * e.clientWidth) / e.scrollWidth - 0.3; // without that an iPhone, which rounds otherwise, cuts off the end
    // Type does not shrink quite evenly, so look, and take off a little more if need be.
    do e.style.fontSize = `${Math.max(12, size).toFixed(2)}px`; while (e.scrollWidth > e.clientWidth && (size -= 0.15) > 12);
  }

  /** The distance at which the detector fits the width of the screen. */
  fitting() { return Math.max(18.4, 15 / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect)); }

  resize() {
    if (this.renderer.xr.isPresenting) return;
    this.awake = AWAKE;
    this.fitName();
    // On a large screen at a stand people read from a few steps away.
    if (this.kiosk) document.body.style.setProperty('--big', Math.max(1, innerWidth < innerHeight ? Math.min(innerWidth / 720, innerHeight / 1280, 2.6) : Math.min(innerWidth / 1600, innerHeight / 900)).toFixed(3));
    this.foot();
    // A new size means new memory for all that is drawn, which takes a moment.
    const fine = Math.min(devicePixelRatio, 2);
    const { width, height } = this.renderer.domElement;
    if (width !== Math.floor(innerWidth * fine) || height !== Math.floor(innerHeight * fine)) {
      this.renderer.setDrawingBufferSize(innerWidth, innerHeight, fine);
      this.sizeLens();
    }
    this.camera.aspect = innerWidth / innerHeight;
    const seat = this.riding ? this.ride.seat : null;
    this.camera.fov = seat?.fov ?? (innerWidth < innerHeight ? 50 : 40);
    this.labels.uniforms.uLeast.value = (22 * Math.tan((this.camera.fov * Math.PI) / 360)) / innerHeight;
    if (this.shift[0] || this.shift[1]) this.camera.setViewOffset(innerWidth, innerHeight, ...this.shift, innerWidth, innerHeight);
    this.makeRoom();
    if (this.tour.on) this.tour.look();
    // Open with the whole detector in view on a narrow screen; once someone has
    // moved the camera, turning the phone leaves it where they put it.
    if ((coarse.matches || embedded) && !this.held && !this.tour.on && !seat) this.camera.position.setLength(this.fitting());
    this.camera.updateProjectionMatrix();
  }

  /** How high the row at the bottom is: the words stand on it. Returns whether that is new. */
  foot() {
    const high = `${document.querySelector('footer').offsetHeight}px`;
    if (high === this.high) return false;
    this.high = high;
    document.body.style.setProperty('--foot', high);
    return true;
  }

  /** Keep the detector in the middle of what the words leave free. */
  makeRoom(time = MOVE) {
    const [right, below, above] = this.riding ? [0, this.ride.seat.covered, 0] : this.options.covered;
    const room = [right / 2, (below - above) / 2];
    if (this.inside.on && !this.inside.immerse.on) this.inside.limits();
    if (room.join() === this.room.join()) return;
    this.room = room;
    this.moved = [...this.shift, 0, time];
    if (calm.matches) this.stepRoom(time);
  }

  /** Move over with the sheet, at its pace. */
  stepRoom(dt) {
    const { shift, room, moved } = this;
    if (shift[0] === room[0] && shift[1] === room[1]) return;
    moved[2] += dt;
    const k = ease(moved[2] / moved[3]);
    for (const c of [0, 1]) shift[c] = k === 1 ? room[c] : moved[c] + (room[c] - moved[c]) * k;
    if (shift[0] || shift[1]) this.camera.setViewOffset(innerWidth, innerHeight, ...shift, innerWidth, innerHeight);
    else this.camera.clearViewOffset();
  }

  shift = [0, 0]; // px, how far the view is moved over
  room = [0, 0];

  // ── session ──────────────────────────────────────────────────────────────

  async start(mode) {
    if (this.starting || this.renderer.xr.isPresenting) return;
    this.starting = true;
    $('error').textContent = '';
    const again = this.ride?.on; // who is on the ride gets it in the headset, too
    this.ride?.end();
    this.ride?.undo();
    this.options.toggle(false);
    this.tour.end();
    this.run.end();
    if (this.opening) this.setCut(90);
    this.inside.leave(true);
    this.leaveAxis();
    this.guide.visible = false;
    this.guide.wait = 0;
    let session;
    try {
      session = await navigator.xr.requestSession(mode, { requiredFeatures: ['local-floor'], optionalFeatures: ['layers', ...(SAFARI ? [] : ['hand-tracking'])] });
      session.addEventListener('end', () => this.ended());
      const ar = session.environmentBlendMode && session.environmentBlendMode !== 'opaque';
      this.saved = { position: this.camera.position.clone(), quaternion: this.camera.quaternion.clone() };
      this.orbit.enabled = false;
      this.scene.background = ar ? null : VOID;
      this.studio.clear = 0;
      this.studio.setRoom(!ar, 0);
      this.roomy = ar;
      this.spots = {};
      this.lattice.visible = this.showLattice && !ar; // it would run through the walls
      this.stats.start(session, this.renderer);
      this.shadow.setRich(true);
      this.bake.on = true;
      this.input.attach(session);
      this.pending = ar ? 'table' : 'life';
      this.cutBefore = this.cut;
      if (ar) this.setCut(PLACES.room.cut);
      this.arriving = true;
      this.boarding = again && !this.kiosk; // a kiosk sees to that by itself
      this.showCurrent(ARRIVE);
      await this.renderer.xr.setSession(session);
      this.renderer.xr.getReferenceSpace().addEventListener('reset', () => { if (this.ride?.on) { this.ride.lost = true; return; } if (this.ride?.loose) this.ride.land(); this.pending = this.scaleName; });
      this.stats.setRate(session, 72); // the time goes into the light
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
    this.failed = 0; // the page may still do
    this.run.end();
    this.ride?.end();
    if (this.ride) this.ride.loose = false;
    this.ride?.undo();
    this.inside.leave(true);
    const kept = this.roomy && (this.tour.on ? this.tour.saved.cut : this.cut) === PLACES.room.cut; // not one the user chose there
    this.roomy = false;
    this.shadow.setRich(false);
    this.bake.on = false;
    this.tour.end();
    this.run.end();
    if (kept) this.setCut(this.cutBefore);
    this.input.reset();
    this.pending = null;
    this.arriving = false;
    this.panel.visible = false;
    this.studio.setRoom(true, FLAT_FLOOR);
    this.toggleLattice(this.showLattice);
    light.uFine.value = this.lit;
    this.scene.background = VOID;
    this.rig.position.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.setWorld('life');
    if (this.saved) {
      this.camera.position.copy(this.saved.position);
      this.camera.quaternion.copy(this.saved.quaternion);
      this.camera.scale.setScalar(1);
    }
    this.glide = null;
    this.orbit.enabled = true;
    this.resize();
    this.sizeLens();
    $('session').textContent = this.stats.summary();
  }

  // ── frame ────────────────────────────────────────────────────────────────

  frame(time, frame) {
    if (!frame && !this.onScreen) return; // scrolled out of the page around it
    // The sheet stays under the finger only if it need not wait for a drawing.
    if (!frame && this.options.held) { this.seen = null; return; }
    // With nobody at it 60 drawings a second do, on a screen that can show 120 as well. One with 90 gets them all.
    if (!frame && !this.awake && !this.options.isOpen && Math.abs(time - this.last) < 10.5) return;
    // After a pause (headset off, system menu) carry on without a jump.
    const passed = Math.max(0, (time - this.last) / 1000);
    const dt = Math.min(0.05, passed);
    this.pulling = Math.min(0.25, passed); // a focus pull keeps time with its square on a slow machine, too
    this.last = time;
    const session = frame && this.renderer.xr.getSession();
    const target = this.renderer.getRenderTarget(); // in a session it is the headset's own
    let whole = true;
    try { this.advance(time, frame, passed, dt, session); } catch (e) { whole = this.mend(e, target); }
    this.ring = 0;
    try {
      if (session || !this.doze(dt)) this.draw(!session && this.lensOn, dt);
      if (dt) this.sounds(dt, !!session || this.riding);
    } catch (e) { whole = this.mend(e, target); }
    this.swept = 0;
    if (whole) this.failed = 0; else this.recover(++this.failed);
  }

  failed = 0; // frames in a row in which something went wrong
  faults = new Set(); // what has been reported

  report(e) {
    const what = String(e?.message ?? e);
    if (this.faults.has(what)) return;
    this.faults.add(what);
    console.error(e);
  }

  /** One mistake must not stop the picture: an exception would end the loop, without a word. Put back what a drawing changes on its way. */
  mend(e, target) {
    this.report(e);
    const { renderer, camera } = this;
    renderer.xr.enabled = true; // off while the shadows and the baked light are drawn
    renderer.setRenderTarget(target);
    renderer.autoClear = true;
    this.scene.background = this.roomy ? null : VOID;
    camera.layers.set(0);
    camera.layers.enable(OVERLAY);
    return false;
  }

  /** It goes wrong again and again: leave what may be the reason, and in the end give up. */
  recover(times) {
    if (times === 3) {
      for (const leave of [() => this.tour.end(), () => this.run.end(), () => this.inside.leave(true), () => this.ride?.end(), () => this.ride?.undo(), () => this.kiosk?.show(), () => { if (this.renderer.xr.isPresenting && !this.kiosk) this.togglePanel(true); }]) {
        try { leave(); } catch (e) { this.report(e); }
      }
    }
    if (times % 60) return;
    this.fail('Something went wrong. Reload the page to continue.');
    if (this.renderer.xr.isPresenting) this.exit(); else if (this.kiosk) this.startAgain();
  }

  /** Everything that moves, up to the moment of this frame. */
  advance(time, frame, passed, dt, session) {
    if (session) {
      const space = this.renderer.xr.getReferenceSpace();
      const pose = space && frame.getViewerPose(space);
      if (pose) {
        this.head.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
        const q = pose.transform.orientation;
        this.headQuat.set(q.x, q.y, q.z, q.w);
        if (this.pending) {
          if (this.tour.on) { this.tour.jump = true; this.tour.look(); } else this.place(this.pending);
          this.pending = null;
          if (this.boarding) this.startRide();
          this.boarding = false;
          if (!this.ride?.on && !this.ride?.loose) this.togglePanel(true);
          if (this.arriving && !this.tour.on) this.showCurrent(ARRIVE); // from now, not from the press of the button
          this.arriving = false;
        }
        if (session.visibilityState === 'visible') this.tour.step(dt);
        this.inside.immerse.step(dt);
        this.bib.share = this.stats.share;
        if (this.panel.visible) this.panel.fresh();
        if (session.visibilityState === 'visible') this.input.update(dt, frame, space, session);
        this.solid.note();
        this.clear.step(dt);
      }
      if (this.stats.tick(time, session, this.renderer, (this.bake.busy && !this.inside.on) || (this.run.on && this.run.todo.length > 0)) && this.panel.visible) this.panel.setFps(this.stats.fps);
    } else if (this.riding) {
      this.stepRoom(dt);
      this.inside.immerse.step(this.ride.paused ? 0 : dt);
      this.watch(time);
    } else if (this.orbit.enabled) {
      this.tour.step(dt);
      if (this.opening) this.stepOpening(dt);
      this.stepRoom(dt);
      if (this.tour.on) $('t-line').children[this.tour.i].firstChild.style.transform = `scaleX(${(this.tour.t / this.tour.stop.time).toFixed(4)})`;
      if (this.glide) this.stepGlide(dt);
      this.stepGuide(dt);
      this.inside.step(dt);
      this.orbit.update(dt);
      this.inside.give(dt);
      this.stepAxis(dt);
      this.settle();
      this.reach();
      if (!this.inside.on) this.plate.look(this.camera, this.orbit.getDistance(), dt); else this.plate.rested = 0;
      this.watch(time);
    }
    // A headset that is taken off may go on asking for frames that nobody sees.
    if (session && session.visibilityState !== 'visible') this.unseen += passed;
    else {
      if (this.kiosk) this.kiosk.step(passed + this.unseen, !!session); else this.ride?.alone(Math.min(0.25, passed + this.unseen)); // the captions keep time on a slow machine, too
      this.unseen = 0;
    }
    if (this.ride?.on && this.ride.paused) dt = 0; // all of it stands still
    if (session) _v.copy(this.head).applyMatrix4(this.rig.matrixWorld); else _v.copy(this.camera.position);
    this.labels.update(_v.applyMatrix4(_m.copy(this.world.matrix).invert()), dt);
    light.uNear.value = Math.min(1, _v.length() / 16);
    if (!calm.matches) light.uTime.value += dt;
    const { run } = this;
    if (run.on && !(session && session.visibilityState !== 'visible')) run.step(dt, !!session && light.uFine.value > 0);
    const met = !run.on && this.shot?.update(dt, !!session && light.uFine.value > 0);
    if (met && this.colliding) this.collide();
    const { steady } = this.beams;
    const flow = this.ride?.beam;
    steady.value = (run.on || flow) && !calm.matches ? Math.min(1, Math.max(0, steady.value + (run.playing || flow ? dt : -dt) * 1.4)) : 0;

    this.beams.visible = !calm.matches && !this.inside.on && ((this.colliding && light.uFront.value < 1e8) || steady.value > 0);
    if (run.on) this.bib.sparkle(run, !this.inside.on); else this.bib.update(this.shot?.t, this.colliding);
    this.soft.update(run, run.on && !this.inside.on && !calm.matches);
    if (this.inside.on) this.inside.update(dt);
  }

  /** Let the camera be heard: the motor in the lens for focus and zoom, the servo for a move of its own.
   *  In a headset (`away`) the servo is what turns the detector. */
  sounds(dt, away) {
    const now = [Math.log(this.orbit.getDistance()), this.orbit.getAzimuthalAngle(), this.orbit.getPolarAngle()];
    const [zoom, turn, tilt] = now.map((v, i) => Math.abs(v - (this.stood?.[i] ?? v)));
    this.stood = now;
    const { foley } = this.music;
    if (!foley) return;
    foley.hum(this.run.playing);
    const own = !!this.glide || this.gliding; // its last step counts
    this.gliding = !!this.glide;
    const servo = own && !calm.matches ? (zoom + Math.min(turn, 2 * Math.PI - turn) + tilt) / dt : 0;
    if (away) foley.move(0, this.swept); else foley.move(this.ring + (own ? 0 : (0.8 * zoom) / dt), servo);
  }

  awake = AWAKE; // s left
  dozing = false; // nothing moves, except perhaps the dust

  /** Whether this frame can be left out: when nothing in view moves, the last one still stands.
   *  The dust drifts so slowly that a dozen pictures a second show it. */
  doze(dt) {
    this.awake = Math.max(0, this.awake - dt);
    const { studio, labels, guide, orbit, camera, focus } = this;
    const still = this.awake === 0 && this.plate.rested > 0.5 && !this.run.on && !this.ride?.on && !this.tour.on && !this.opening && !this.glide
      && !(this.colliding && light.uFront.value < 1e8) && !this.beams.visible && !this.bib.visible && !this.soft.visible
      && !guide.visible && !(guide.wait > 0)
      && (studio.clear === 0 || studio.clear === 1) && (labels.uniforms.uFade.value === 1 || !labels.visible)
      && this.apart === (this.xy ? 1 : 0)
      && (!this.lensOn || (this.pull === 1 && !this.tap && !this.blind && $('focus').hidden && Math.abs(this.aperture - 1) < 0.002
        && (!!this.subject || Math.abs(focus / camera.position.distanceTo(orbit.target) - 1) < 0.001)));
    if (still !== this.dozing) {
      this.dozing = still;
      this.seen = null; // the time between two of these says nothing about how fast it draws
      if (still && this.pace.level) { this.pace.relax(); this.sizeLens(); }
    }
    this.lately = still ? this.lately + dt : 0;
    if (!still || this.lately >= DOZE[studio.dust.visible && !calm.matches ? 0 : 1]) { this.lately = 0; return false; }
    return true;
  }

  lately = 0; // s since the last drawing, meanwhile

  /** The view turns on a little after a swipe. The last of it, too slow to see, goes on for seconds:
   *  stop it there. */
  settle() {
    const { orbit, camera } = this;
    const moved = this.stoodAt ? this.stoodAt.distanceTo(camera.position) : 0;
    this.stoodAt = (this.stoodAt ?? new Vector3()).copy(camera.position);
    if (!moved || this.grip || this.glide || orbit.autoRotate || this.opening || this.tour.on) return;
    if (moved > (0.03 * 2 * Math.tan((camera.fov * Math.PI) / 360) * orbit.getDistance()) / this.renderer.domElement.height) return;
    // Without the damping the controls would go the rest of the way in one step, so that is taken back.
    const [at, to] = [camera.position.clone(), orbit.target.clone()];
    orbit.enableDamping = false;
    orbit.update(0);
    orbit.enableDamping = true;
    camera.position.copy(at);
    orbit.target.copy(to);
    camera.lookAt(to);
    this.stoodAt.copy(at);
  }

  /** What is in front of the camera: the detector, or the collision itself. */
  get stage() { return this.inside.on ? this.inside.scene : this.scene; }

  /** Close to something the camera has to draw what is closer still. */
  reach() {
    const near = Math.min(0.05, Math.max(0.0015, 0.15 * this.orbit.getDistance()));
    if (Math.abs(near / this.camera.near - 1) < 0.15) return;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  draw(lens, dt = 0) {
    const { renderer, stage: scene, camera, labels } = this;
    renderer.info.reset();
    if (!this.inside.on) {
      const changed = this.shadow.update(renderer);
      this.bake.step(renderer, dt, changed, !this.tour.on);
    }
    this.rig.updateMatrixWorld();
    labels.uniforms.uFlat.value = renderer.xr.isPresenting ? 0 : 1;
    if (!lens) { renderer.render(scene, camera); return; }
    let want = camera.position.distanceTo(this.orbit.target);
    if (this.subject) {
      const z = _v.copy(this.subject).sub(camera.position).dot(camera.getWorldDirection(_w));
      if (z > 0.1) want = z; else this.subject = null; // the camera has passed it
    }
    if (this.pull < 1) {
      // Even steps on a lens's focus ring are even steps in 1 / distance.
      this.pull = Math.min(1, this.pull + (dt && this.pulling) / this.pullTime);
      const x = Math.min(1, this.pull / this.arrive);
      const k = x * x * (3 - 2 * x);
      // Then it hunts: a little too far, a little back, and still.
      const q = Math.max(0, (this.pull - this.arrive) / (1 - this.arrive || 1));
      const past = 0.13 * this.hunt * Math.sin(3 * Math.PI * q) * (1 - q) ** 1.5 * Math.sign(want - this.pullFrom);
      // The ring turns with the pull, faster for a longer one. A short one is short, not hurried.
      this.ring = x === 1 ? 0.35 * this.hunt * Math.abs(Math.cos(3 * Math.PI * q)) * (1 - q) : ((6 * x * (1 - x)) / PULL) * (0.45 + 0.55 * Math.min(1, Math.abs(Math.log(want / this.pullFrom)) * 4));
      this.focus = (1 + past) / ((1 - k) / this.pullFrom + k / want);
    } else if (this.subject) this.focus = want;
    else this.focus = this.focus && !calm.matches ? this.focus + (want - this.focus) * Math.min(1, dt * 1.6) : want;
    camera.layers.set(0);
    this.aperture += ((this.riding && this.inside.on ? 0.06 : (this.tour.on || this.riding) && !this.subject ? 0.25 : 1) - this.aperture) * (dt ? Math.min(1, dt * 2) : 1); // sharp where words point
    this.lens.render(renderer, scene, camera, this.focus, this.aperture * (1 - this.apart), this.inside.on || !this.last ? null : this.plate); // a drawing is sharp all over
    if (this.tap) this.focusOn(this.tap); else this.autofocus(dt);
    this.markAt();
    // Labels stay sharp: they are type, not scenery.
    camera.layers.set(OVERLAY);
    scene.background = null;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(scene, camera);
    renderer.autoClear = true;
    scene.background = VOID;
    camera.layers.set(0);
    camera.layers.enable(OVERLAY);
  }

  sizeLens() {
    const { width, height } = this.renderer.domElement;
    const { size, taps, share } = this.pace.now;
    const k = Math.min(size, Math.sqrt(MOST / (width * height)));
    const at = [Math.round(width * k), Math.round(height * k)];
    if (at.join() !== this.plate.size?.join()) { this.lens.setSize(...at); this.plate.setSize(...at); }
    this.lens.bokeh.uniforms.uTaps.value = taps;
    this.bib.share = share;
    if (!this.renderer.xr.isPresenting) light.uFine.value = this.lit;
    document.body.classList.toggle('lean', this.lensOn && !this.moving.air);
  }

  // A view that stands still takes much less time than one that moves (plate.js). So each has a
  // pace of its own, and neither has to find out again at every touch.
  paces = [new Pace(), new Pace()];
  resting = 0; // which one: 1 when it stands still
  get pace() { return this.paces[this.resting]; }

  /** Nothing takes much time any more: everything at full quality, at once. */
  relax() { for (const p of this.paces) p.relax(); this.sizeLens(); }

  /** How much of the light the page works out. */
  /** What there is time for while the view moves. The light goes by this at rest, too, where a copy holds it
   *  and it takes no time: it must not go and come each time that the camera stops. */
  get moving() { return this.paces[0].now; }

  get lit() { return this.fine && (this.moving.fine || !this.lensOn) ? 1 : 0; }

  /** The flat page draws fewer pixels on a machine that falls behind. It keeps its lens: without it all pixels
   *  of the screen would have to be drawn again, which takes longer than the lens does. */
  watch(time) {
    const ms = time - (this.seen ?? time);
    this.seen = time;
    if (this.options.isOpen && ms > 0 && ms < 1000) this.options.beat(ms, this.lensOn ? this.plate.size[0] / this.renderer.domElement.width : null, this.dozing);
    const clear = this.lensOn && !this.moving.air ? 1 : 0; // it goes and comes in half a second
    if (this.studio.clear !== clear && ms > 0) this.studio.breathe(clear ? Math.min(1, this.studio.clear + ms / 500) : Math.max(0, this.studio.clear - ms / 500));
    if (!this.lensOn || this.steady || ms <= 0 || ms > 1000 || document.hidden || this.dozing) return;
    const resting = this.plate.rested > 0.2 ? 1 : 0;
    if (resting !== this.resting) { this.resting = resting; this.sizeLens(); return; }
    if (this.pace.tick(ms)) this.sizeLens();
  }

  unseen = 0; // s of a session since anyone last saw a frame
  head = new Vector3(0, 1.6, 0); // in rig space
  headQuat = new Quaternion();

  headYaw() { return new Euler().setFromQuaternion(this.headQuat, 'YXZ').y; }

  /** Set the detector down at a scale and stand the user in front of it. */
  place(name) {
    this.input.grabbing = -1; // a hand that holds the detector takes hold of it anew
    if (this.inside.immerse.on) { this.inside.immerse.place(); if (this.panel.visible) this.placePanel(); return; }
    if (this.roomy) name = 'table';
    this.setWorld(name);
    this.standAt(PLACES[this.roomy ? 'room' : name]);
    if (this.panel.visible) this.placePanel();
    if (this.run.chart.visible) this.placeChart();
    this.changed();
  }

  /** How far it is cut open before anyone chooses. */
  get usualCut() { return this.roomy ? PLACES.room.cut : 90; }

  /** Stand the user at `stand`, facing `look`, whichever way they had turned. */
  standAt({ stand, look, up }) {
    const want = Math.atan2(stand[0] - look[0], stand[2] - look[2]);
    this.rig.rotation.y = want - this.headYaw();
    this.rig.position.set(0, 0, 0);
    this.rig.updateMatrixWorld();
    const p = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    this.rig.position.set(stand[0] - p.x, up ? up - p.y : 0, stand[2] - p.z);
    this.rig.updateMatrixWorld();
  }

  setWorld(name) {
    const { scale, under, between: [low, high] = [-Infinity, Infinity], world = [0, Math.min(high, Math.max(low, this.head.y - under)), 0] } = PLACES[this.roomy ? 'room' : name];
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
    const far = WALK * dt;
    const way = this.solid.walk((x * Math.cos(yaw) + y * Math.sin(yaw)) * far, (-x * Math.sin(yaw) + y * Math.cos(yaw)) * far);
    this.rig.position.x += way.x;
    this.rig.position.z += way.z;
    this.rig.updateMatrixWorld();
  }

  rise(v, dt) {
    this.rig.position.y = Math.min(6, Math.max(-5, this.rig.position.y + v * RISE * dt));
    this.rig.updateMatrixWorld();
  }

  /** The right stick, `push` -1 to 1. In VR it turns the user, as in a first-person game. Over
   *  passthrough the room stays where it is, so it turns the detector, or the diagram of the
   *  collision, about its own middle: to the right the near side goes to the right. */
  spin(push, dt) {
    // It starts and stops softly, and turns as far at any frame rate.
    const late = (this.spinning - push) * (1 - Math.exp(-dt / SOFT));
    const angle = push * dt + late * SOFT;
    this.spinning -= late;
    if (Math.abs(this.spinning) < 0.004) { this.spinning = 0; return; }
    if (!this.roomy) { this.turn(-TURN * angle); return; }
    const micro = this.inside.immerse.on;
    if (!micro && this.tour.on && this.tour.world.t < 1) return; // it is being moved already
    const m = micro ? this.inside.quanta.matrix : this.world.matrix;
    const { x, y, z } = _v.setFromMatrixPosition(m);
    m.premultiply(_m.makeRotationY(SPIN * angle)).setPosition(x, y, z);
    this.swept = (SPIN * Math.abs(angle)) / dt;
    if (!micro) this.moveWorld(m);
  }

  /** Turn the user where they stand: about the head, which can be anywhere in their room. */
  turn(angle) {
    const { rig, head } = this;
    const { x, z } = _v.copy(head).applyMatrix4(rig.matrixWorld);
    rig.rotation.y += angle;
    rig.updateMatrixWorld();
    _v.copy(head).applyMatrix4(rig.matrixWorld);
    rig.position.x += x - _v.x;
    rig.position.z += z - _v.z;
    rig.updateMatrixWorld();
  }

  spinning = 0;
  swept = 0; // rad/s, how fast the detector was turned in this frame

  ride = null; // ride.js, once someone has asked for it
  get riding() { return !!this.ride?.on && this.ride.flat; } // on the page
  roomy = false; // the user's own room is around the detector
  spots = {}; // where the user has put the menu, for each scenery: [to the left, m from the head, up]

  /** What is in front of the user in a headset. */
  get scenery() { return this.inside.immerse.on ? 'inside' : this.tour.on ? 'tour' : this.scaleName; }

  /** The menu where the user last put it, or within reach of the eye, below and left
   *  of the view of the detector. */
  placePanel() {
    const head = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    // For bare hands it is as large as before to the eye, but near enough to touch.
    const near = this.input.handy ? 0.55 : 1;
    const [left, far, up, size = 1] = this.spots[this.scenery] ?? [...this.usual(head).map((v, i) => (i ? near * v : v)), near];
    const yaw = this.rig.rotation.y + this.headYaw() + left;
    this.panel.position.set(head.x - Math.sin(yaw) * far, head.y + up, head.z - Math.cos(yaw) * far);
    this.panel.scale.setScalar(size);
    this.panel.lookAt(head);
    this.panel.updateMatrixWorld();
    this.clear.place(this.panel);
  }

  /** Where the menu comes if nobody has moved it. */
  usual(head) { return (this.roomy && this.scenery === 'table' ? PLACES.room.menu : null) ?? [{ tour: 0.74, inside: 1.08 }[this.scenery] ?? this.besideModel(head), 0.95, -0.22]; }

  /** Whether the user has walked or turned away from the menu, so that it is hard to see. */
  get leftBehind() {
    const head = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    const { x, z } = _w.copy(this.panel.position).sub(head);
    const off = Math.atan2(-x, -z) - this.rig.rotation.y - this.headYaw();
    // In some places it comes farther to the side than that by itself, and a hand can put it farther away.
    return Math.hypot(x, z) > Math.max(BEHIND[0], (this.spots[this.scenery]?.[1] ?? 0) + 0.3) || Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) > Math.max(BEHIND[1], this.usual(head)[0] + 0.17);
  }

  /** The histogram beside the detector, on the other side than the menu, facing the user. */
  placeChart() {
    const { chart } = this.run;
    const head = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    const [left, far, up, size = 1] = this.spots[`${this.scenery} chart`] ?? [-Math.max(this.scaleName === 'life' ? 1.05 : 0, this.besideModel(head, -1) + 0.12), 1.3, this.roomy ? -0.02 : 0.05];
    const yaw = this.rig.rotation.y + this.headYaw() + left;
    chart.position.set(head.x - Math.sin(yaw) * far, head.y + up, head.z - Math.cos(yaw) * far);
    chart.scale.setScalar(size);
    chart.lookAt(head);
    chart.updateMatrixWorld();
    this.clear.place(chart);
  }

  toggleChart(on = !this.run.chart.visible) {
    this.run.chart.visible = on;
    if (on) this.placeChart();
    this.panel.draw();
  }

  /** What a hand can take hold of and move. */
  get menus() { return [this.panel, this.run.chart]; }

  /** How far to the left (`side` -1: to the right) the menu clears a model that is within arm's reach. */
  besideModel(head, side = 1) {
    const usual = 0.6;
    if (_v.setFromMatrixPosition(this.world.matrix).distanceTo(head) - 6 * this.world.matrix.getMaxScaleOnAxis() > 2) return usual;
    const ahead = this.rig.rotation.y + this.headYaw();
    let edge = 0;
    for (let i = 0; i < 24; i++) {
      const a = (i / 12) * Math.PI;
      _v.set(6 * Math.cos(a), 6 * Math.sin(a), i % 2 ? 6 : -6).applyMatrix4(this.world.matrix).sub(head);
      const left = Math.atan2(-_v.x, -_v.z) - ahead;
      edge = Math.max(edge, side * Math.atan2(Math.sin(left), Math.cos(left)));
    }
    return Math.min(1.3, Math.max(usual, edge + 0.34)); // half the menu, and a little air
  }

  /** A hand carries the menu, or the histogram, at the end of its ray. It turns to face the user. */
  carryPanel(origin, dir, far, at, panel = this.panel) {
    const head = this.head.clone().applyMatrix4(this.rig.matrixWorld);
    const to = _w.copy(dir).multiplyScalar(far).add(origin);
    // Turn first and then bring the point that is held to the ray; twice, as one changes the other.
    for (let i = 0; i < 2; i++) {
      panel.lookAt(head);
      panel.position.copy(to).sub(_v.copy(at).multiply(panel.scale).applyQuaternion(panel.quaternion));
    }
    panel.updateMatrixWorld();
    this.clear.put(panel);
    const { x, y, z } = _v.copy(panel.position).sub(head);
    const left = Math.atan2(-x, -z) - this.rig.rotation.y - this.headYaw();
    this.spots[panel === this.panel ? this.scenery : `${this.scenery} chart`] = [left, Math.hypot(x, z), y, panel.scale.x];
  }

  // ── actions, shared by the page, the panel and the controllers ──────────

  /** The collision that is chosen, or that a physics run has just had. */
  get shot() { return this.run.on ? this.run.view : this.events[this.eventIndex]?.view; }
  get event() { return this.shot?.event; }
  /** Whether there is a collision to see in the detector. */
  get colliding() { return this.showEvent && !!this.event && !this.opening && !this.inside.on; }
  get eventName() { return this.events[this.eventIndex]?.name ?? ''; }

  togglePanel(on = !this.panel.visible) {
    const was = this.panel.visible;
    this.panel.visible = on;
    if (on && was && this.leftBehind) delete this.spots[this.scenery]; else if (!on || was) return;
    this.placePanel();
  }

  stepEvent(d) {
    if (this.tour.on) { if (this.tour.i + d < STOPS.length) this.tour.go(this.tour.i + d); return; } // the same keys and buttons
    if (this.run.on) { this.run.go(d); return; }
    if (!this.events.length) return;
    this.eventIndex = (this.eventIndex + d + this.events.length) % this.events.length;
    this.showCurrent();
  }

  /** `wait`: seconds until the collision, for someone who has only just come in. */
  showCurrent(wait = 0) {
    const running = this.run.on;
    this.events.forEach((e, i) => { e.view.visible = !running && this.showEvent && i === this.eventIndex && !this.opening; });
    light.uKick.value = calm.matches ? 0 : 1;
    if (running) { this.run.place(); if (this.inside.on) this.inside.show(); this.changed(); return; }
    this.events[this.eventIndex]?.view.play(!calm.matches, wait);
    this.bib.shuffle();
    if (this.inside.on) this.inside.show();
    else if (calm.matches && this.colliding && !wait) this.collide(); // otherwise when the beams meet
    const ev = this.event;
    $('event').textContent = ev ? ev.title || this.eventName : 'No event loaded';
    $('source').replaceChildren(...(ev ? [Object.assign(document.createElement('span'), { className: 'whose', textContent: `${ev.title ? this.eventName : 'event'} ` }), `${this.eventIndex + 1}`,
      Object.assign(document.createElement('span'), { className: 'of', textContent: ` of ${this.events.length}` }), ` · ${ev.tracks} tracks`,
      Object.assign(document.createElement('span'), { className: 'hits', textContent: ` · ${ev.hits.length} hits` }), ` · ${ev.energy.toFixed(0)} GeV`] : []));
    this.fitName();
    this.changed();
  }

  /** The moment of the collision, heard and felt. */
  collide() {
    if (this.ride?.quick) return;
    if (this.music.playing) this.music.foley?.thud();
    if (this.music.knocks && !embedded) knock(this.renderer.xr.getSession());
  }

  toggleEvent() { this.showEvent = !this.showEvent; this.showCurrent(); }

  /** Is this part there to be seen? */
  sees(i) { return this.showDetector && this.shown[i]; }

  /** One part. With the detector hidden, the one that is asked for comes back. */
  toggleGroup(i) { this.choose(this.shown.map((on, k) => (k === i ? !this.sees(i) : on)), true); }

  /** The detector as a whole. It comes back with the parts that were chosen. */
  toggleDetector(on = !this.showDetector) { this.choose(this.shown.some(Boolean) || !on ? this.shown : this.shown.map(() => true), on); }

  choose(parts, on = true) {
    this.shown = [...parts];
    this.showDetector = on;
    this.groups.forEach((_, i) => this.detector.setVisible(i, this.sees(i)));
    this.shadow.stale = true;
    this.nameParts();
    this.changed();
  }

  toggleLattice(on = !this.showLattice) {
    this.showLattice = on;
    this.lattice.visible = on;
    this.changed();
  }

  toggleLabels() { this.showLabels = !this.showLabels; this.cutTo(this.cut); this.changed(); }

  /** The page opens on a closed detector. It is cut open, with the slider moving along
   *  to show what that is for, and then the beams collide. */
  open() {
    if (calm.matches || !this.events.length) { this.teach(); return; }
    this.opening = { t: 0 };
    this.labels.wait = true;
    this.labels.uniforms.uFade.value = 0;
    $('cut').step = 'any';
    // Taking hold of the slider ends it where it is.
    for (const type of ['pointerdown', 'keydown']) {
      $('cut').addEventListener(type, () => { if (this.opening) this.setCut(Math.round(this.cut / 15) * 15); }, { once: true, capture: true });
    }
    this.cutTo(0);
    this.showCurrent();
  }

  stepOpening(dt) {
    const t = (this.opening.t += dt);
    const x = Math.max(0, (t - OPEN.wait) / OPEN.time);
    // It gathers speed all the way, as a thing with weight does. It arrives at full
    // speed, goes a few degrees too far, and settles.
    const power = 2.4;
    const after = (x - 1) * OPEN.time;
    this.cutTo(x < 1 ? 90 * x ** power : 90 + ((90 * power) / OPEN.time / 32) * Math.exp(-31 * after) * Math.sin(32 * after));
    $('cut').classList.toggle('held', x > 0 && t < OPEN.wait + OPEN.time + OPEN.rest / 2);
    if (t > OPEN.wait + OPEN.time + OPEN.rest) this.setCut(90);
  }

  /** Ends the opening too, if it is still going, and has the collision happen. */
  setCut(deg) {
    this.wedge = 0;
    const { opening } = this;
    if (opening) {
      this.opening = null;
      this.labels.wait = false;
      $('cut').classList.remove('held');
      $('cut').step = 15;
    }
    this.cutTo(deg);
    this.changed();
    if (opening) { this.showCurrent(); this.teach(); }
  }

  /** On a touch screen a hand then shows that the detector can be turned, unless
   *  someone has touched the page already. */
  teach() {
    if (!coarse.matches || this.touched || this.held || this.tour.on) return;
    this.guide.wait = calm.matches ? 2.5 : 3.8; // the collision first, and time to find out
  }

  stepGuide(dt) {
    const { guide, camera, orbit } = this;
    const busy = this.touched || this.held || this.tour.on || this.options.isOpen || !!this.opening;
    if (guide.wait > 0) {
      guide.wait -= dt;
      if (busy) guide.wait = 0;
      else if (guide.wait <= 0) guide.start(document.querySelector('footer').getBoundingClientRect().top, calm.matches);
    }
    if (!guide.visible) return;
    const x = guide.step(dt, busy);
    // The view gives a little, a fraction of what it does for a real finger, and ends where it was.
    if (x) camera.position.sub(orbit.target).applyAxisAngle(camera.up, (-GIVE * x * 2 * Math.PI) / innerHeight).add(orbit.target);
    guide.lit(this.world, camera);
  }

  cutTo(deg) {
    this.cut = deg;
    const was = this.detector.uniforms.uCut.value.y;
    this.detector.setCut(deg);
    if (this.detector.uniforms.uCut.value.y !== was) this.shadow.stale = true; // it opens in steps of a sector
    this.labels.setCut(deg);
    this.nameParts();
    $('cut').value = deg;
    fill($('cut'));
    $('cutval').textContent = `${Math.round(deg)}°`;
  }
}

/** A phone or tablet with Android offers VR for a cardboard box with lenses, which this page does not. */
async function handheld() {
  const agent = navigator.userAgent;
  if (!/Android/.test(agent) || /Quest|OculusBrowser|Pico|Wolvic/i.test(agent)) return false;
  const about = navigator.userAgentData;
  const { formFactors: is = [] } = await about?.getHighEntropyValues?.(['formFactors']).catch(() => ({})) ?? {};
  return is.length ? !is.includes('XR') : about?.mobile || /Mobile/.test(agent);
}

const app = new App();
window.app = app; // for the test suite and the console
app.init().catch((e) => {
  console.error(e);
  $('status').textContent = '';
  app.fail(`The detector could not be loaded (${e.message}). Check the connection and reload.`);
});

if (!embedded && 'serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${BASE}vr/sw.js`).then(saveOffline).catch((e) => console.warn('offline copy unavailable', e));
}

/** Keep exactly the files this visit used, so the next one works offline: all of one version. */
async function saveOffline() {
  await navigator.serviceWorker.ready;
  while (!document.body.dataset.ready) {
    if (document.body.dataset.error) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  await app.gear; // the controllers of a headset
  const page = location.href.split(/[?#]/)[0];
  const used = new Set(performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin) && !u.endsWith('/sw.js')));
  const cache = await caches.open('maia-vr-1'); // the name in sw.js
  const have = new Set((await cache.keys()).map((r) => r.url));
  const lasting = (u) => /\/assets\/|\/detector\.bin\?v=|\.woff2$/.test(u); // also in sw.js
  const load = async (u) => {
    const r = await fetch(u); // mostly from the browser's own cache
    if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`);
    return r;
  };
  const html = await load(page);
  // A new version may have come out since this page was opened. The next visit saves that.
  if (!(await html.clone().text()).match(/assets\/[\w-]+\.\w+/g).every((a) => used.has(new URL(`../${a}`, page).href))) return;
  const files = await Promise.all([...used].filter((u) => !(have.has(u) && lasting(u))).sort((a, b) => lasting(b) - lasting(a)).map(async (u) => [u, await load(u)]));
  // All of it is here. First what is new, then what takes the place of something, and the page itself last.
  for (const [u, r] of files) await cache.put(u, r);
  await cache.put(page, html);
  for (const u of have) if (u !== page && !used.has(u)) await cache.delete(u);
  document.body.dataset.offline = 'true';
}
