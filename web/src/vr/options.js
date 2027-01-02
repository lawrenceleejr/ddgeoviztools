// The page's own options, for a laptop or a phone: everything the in-headset
// panel does, plus what only a flat screen needs. Text and hairlines.
import { MOVE, CURVE } from './ease.js';
import { canKnock } from './haptics.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

// Camera positions in metres; the opening faces +x.
const VIEWS = {
  Overview: [13.6, 7.2, 10.2],
  Side: [18.4, 0.6, 0],
  'Along the beam (x–y)': [0, 0, 18.4],
  Above: [0.6, 18.4, 0],
  Collision: [2.3, 1.7, 1.5],
  'The tunnel': [7.5, 3.4, 27],
};

const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** The surface of matte glass: a small tile of fine grain, white and black of
 *  low opacity, two dots to a pixel. Each dot is softened by its neighbours
 *  across the edges too, so the tile repeats unseen. */
function matte(size = 256) {
  const h = Float32Array.from({ length: size * size }, () => Math.random() - 0.5);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const canvas = el('canvas', { width: size, height: size });
  const c = canvas.getContext('2d');
  const img = c.createImageData(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = (at(x, y) * 2 + at(x + 1, y) + at(x - 1, y) + at(x, y + 1) + at(x, y - 1)) / 3;
    const k = (y * size + x) * 4;
    img.data.fill(v > 0 ? 255 : 0, k, k + 3);
    img.data[k + 3] = Math.abs(v) * (v > 0 ? 15 : 26);
  }
  c.putImageData(img, 0, 0);
  return `url(${canvas.toDataURL()})`;
}

const KEYS = 'maia-keys'; // what someone who speaks to the page, or whose hand slips, can turn off

export class Options {
  keys = true; // the letters do something

  constructor(app) {
    this.app = app;
    try { this.keys = localStorage.getItem(KEYS) !== 'off'; } catch { /* private window */ }
    this.root = $('options');
    this.root.style.setProperty('--glass', matte());
    this.root.style.setProperty('--move', `${MOVE}s ${CURVE}`);
    this.dragging(this.root.querySelector('.top'));

    $('cuts').append(...[0, 45, 90, 135, 180].map((d) => el('button', { textContent: `${d}°`, value: d, onclick: () => app.setCut(d) })));

    this.checks = [];
    const check = (where, label, get, set, color) => {
      const box = el('input', { type: 'checkbox', onchange: () => set(box.checked) });
      if (color) box.style.accentColor = color;
      $(where).append(el('label', {}, box, label));
      this.checks.push([box, get]);
    };
    app.groups.forEach((g, i) => check('parts', g.label, () => app.sees(i), () => app.toggleGroup(i), `rgb(${g.rgb})`));
    check('parts', 'Accelerator', () => app.showLattice, () => app.toggleLattice(), 'rgb(116, 128, 146)');
    check('parts', 'Event', () => app.showEvent, () => app.toggleEvent(), '#edd2a4');
    check('names', 'Detector labels', () => app.showLabels, () => app.toggleLabels());
    check('turning', 'Turn slowly', () => app.orbit.autoRotate, (on) => { app.orbit.autoRotate = on; });
    check('sounds', 'Sounds of the camera and collisions', () => app.music.effects, (on) => app.music.set({ effects: on }));
    if (canKnock) check('sounds', 'Vibrate at a collision', () => app.music.knocks, (on) => app.music.set({ knocks: on }));
    check('picture', 'Depth of field and glow', () => app.lensOn, (on) => app.setLens(on));
    check('picture', 'Full lighting', () => app.fine, (on) => app.setFine(on));
    check('picture', 'Light and dust in the air', () => app.studio.haze, (on) => app.setHaze(on));
    check('keys', 'Keyboard shortcuts', () => this.keys, (on) => {
      this.keys = on;
      if (!app.kiosk) try { localStorage.setItem(KEYS, on ? '' : 'off'); } catch { /* private window */ }
    });
    const all = (on) => app.choose(app.groups.map(() => on));
    $('all').onclick = () => all(true);
    $('none').onclick = () => all(false);
    $('views').append(...Object.entries(VIEWS).map(([name, at]) => el('button', { textContent: name, onclick: () => app.view(at) })));
    $('views').append(el('button', { textContent: 'Inside the collision', onclick: () => app.inside.enter() }));
    $('replay').onclick = () => { app.run.end(); app.showCurrent(); };
    $('examples').onclick = () => app.backToExamples();
    $('r-graph').onclick = () => { this.toggle(true); this.root.querySelector('.scroll').scrollTop = 0; };

    const page = new URL('./', location.href).href;
    $('snippet').value = `<iframe src="${page}?embed" title="MAIA, a muon collider detector, in 3D" loading="lazy" allow="fullscreen *; xr-spatial-tracking *" style="width:100%;max-width:720px;aspect-ratio:4/3;border:0"></iframe>`;
    $('snippet').onfocus = (e) => e.target.select();
    $('copy').onclick = async () => {
      $('snippet').select();
      const ok = await navigator.clipboard?.writeText($('snippet').value).then(() => true, () => false) || document.execCommand('copy');
      $('copied').textContent = ok ? 'Copied' : 'Press Ctrl+C or ⌘C to copy';
    };

    $('open').onclick = () => this.toggle();
    $('close').onclick = () => this.toggle(false);
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || app.renderer.xr.isPresenting) return;
      if (e.key === 'Escape' && this.isOpen) this.toggle(false);
      if (!this.keys || e.target.matches?.('textarea')) return;
      if (e.key === 'o' && !document.documentElement.classList.contains('embed')) this.toggle();
      if (e.key === 'f') app.fullScreen();
      if (e.key === 'm') app.music.toggle();
      if (e.key === 'r') app.startOver();
      if (e.key === 'p' && !app.ride?.on && !document.documentElement.classList.contains('embed')) app.savePicture();
    });
  }

  isOpen = false;
  beats = { t: 0, n: 0 };

  /** A frame took `ms`, with `wide` of the width drawn, or null without the lens. Once a second, how many there are. */
  beat(ms, wide, dozing) {
    const b = this.beats;
    b.t += ms; b.n++;
    if (b.t < 1000) return;
    $('fps').textContent = dozing ? 'Nothing is moving, so the picture is only drawn now and then.' : `${Math.round((b.n * 1000) / b.t)} FPS${wide && wide < 1 ? ` at ${Math.round(wide * 100)}% resolution` : ''}${wide && !this.app.moving.air && this.app.studio.haze ? ', light and dust off' : ''}`;
    b.t = b.n = 0;
  }

  held = false; // a finger is moving the sheet

  /** On a phone the sheet can be pulled down by its top. */
  dragging(top) {
    let from = null;
    let [y, t, speed] = [0, 0, 0]; // px, ms, px/ms
    const by = (e) => Math.max(0, e.clientY - from);
    top.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button') || !e.isPrimary || this.root.offsetWidth < innerWidth) return;
      const now = new DOMMatrix(getComputedStyle(this.root).transform).f; // it may be moving still
      from = e.clientY - now;
      [y, t, speed] = [e.clientY, e.timeStamp, 0];
      top.setPointerCapture(e.pointerId);
      this.root.style.transition = 'none';
      this.root.style.transform = `translateY(${now}px)`;
    });
    top.addEventListener('pointermove', (e) => {
      if (from === null) return;
      this.held = true;
      if (e.timeStamp > t) speed += ((e.clientY - y) / (e.timeStamp - t) - speed) * 0.6;
      [y, t] = [e.clientY, e.timeStamp];
      this.root.style.transform = `translateY(${by(e)}px)`;
    });
    const drop = (e) => {
      if (from === null) return;
      // Far enough, or a flick.
      const far = e.type === 'pointerup' && (by(e) > 70 ? speed > -0.4 : by(e) > 8 && speed > 0.5);
      const left = this.root.offsetHeight - by(e);
      from = null;
      this.held = false;
      this.root.offsetHeight; // it goes on from where the finger left it
      this.root.style.transition = this.root.style.transform = '';
      // A flick carries on at the speed of the finger: the curve sets out at 2.25 times its average.
      if (far) this.toggle(false, Math.min(MOVE, Math.max(0.16, (2.25 * left) / Math.max(speed, 0.01) / 1000)));
    };
    top.addEventListener('pointerup', drop);
    top.addEventListener('pointercancel', drop);
  }

  toggle(on = !this.isOpen, time = MOVE) {
    if (on === this.isOpen || (on && (this.app.tour.on || this.app.ride?.on))) return;
    this.isOpen = on;
    clearTimeout(this.leaving);
    this.root.inert = !on;
    const fresh = on && this.root.hidden;
    if (on) this.root.hidden = false;
    else this.leaving = setTimeout(() => { this.root.hidden = true; }, calm.matches ? 0 : time * 1000 + 40);
    // It is drawn once below the edge, which takes a moment, and then has only to move.
    if (fresh && !calm.matches) requestAnimationFrame(() => requestAnimationFrame(() => this.move(time))); else this.move(time);
    $('open').setAttribute('aria-expanded', on);
    $('copied').textContent = '';
    if (!on) $('bad').textContent = '';
    (on ? $('close') : $('open')).focus({ preventScroll: true, focusVisible: this.app.keyed });
  }

  /** The sheet, the row at the bottom and the detector go together. */
  move(time) {
    this.root.style.setProperty('--move', `${time}s ${CURVE}`);
    const row = [...document.querySelector('footer').children, $('run'), $('inside')];
    const from = row.map((e) => e.getBoundingClientRect());
    this.root.classList.toggle('up', this.isOpen);
    document.body.classList.toggle('options', this.isOpen);
    this.app.foot();
    this.app.makeRoom(time);
    if (calm.matches) return;
    for (const a of this.gliding) a.cancel();
    this.gliding = row.flatMap((e, i) => {
      const to = e.getBoundingClientRect();
      const [x, y] = [from[i].left - to.left, from[i].top - to.top];
      return x || y ? [e.animate({ transform: [`translate(${x}px, ${y}px)`, 'none'] }, { duration: time * 1000, easing: CURVE })] : [];
    });
  }

  gliding = [];

  /** Screen that words cover, so the detector can sit in the middle of the rest:
   *  pixels on the right (negative: on the left), at the bottom, and at the top. */
  get covered() {
    const { tour, inside, run } = this.app;
    if (document.documentElement.classList.contains('embed')) return [0, 0, 0]; // the words there are small
    if (tour.on || ((inside.on || run.on) && !this.isOpen)) {
      const box = $(tour.on ? 'tour' : inside.on ? 'inside' : 'run').getBoundingClientRect();
      return innerWidth > innerHeight ? [-Math.max(box.right, $('i-text').getBoundingClientRect().right), 0, 0] : [0, innerHeight - box.top, document.querySelector('.title').getBoundingClientRect().bottom];
    }
    if (!this.isOpen) return [0, 0, 0];
    const [width, height] = [this.root.offsetWidth, this.root.offsetHeight].map((v) => v * (this.root.currentCSSZoom ?? 1)); // where it will stand, not where it is on its way
    return width < innerWidth - 1 ? [width + 12, 0, 0] : [0, height, document.querySelector('.title').getBoundingClientRect().bottom];
  }

  sync() {
    const { app } = this;
    for (const [box, get] of this.checks) box.checked = get();
    for (const b of $('cuts').children) b.setAttribute('aria-pressed', Number(b.value) === app.cut);
    if (this.listed !== app.events) {
      this.listed = app.events;
      $('examples').hidden = app.events === app.examples || !app.examples.length;
      $('events').replaceChildren(...app.events.map((e, i) => el('tr', {},
        el('td', {}, el('button', { textContent: e.view.event.title || e.name, onclick: () => { app.run.end(); app.stepEvent(i - app.eventIndex); } })),
        el('td', { textContent: e.view.event.tracks }),
        el('td', { textContent: e.view.event.energy.toFixed(0) }))));
    }
    [...$('events').rows].forEach((r, i) => r.cells[0].firstChild.setAttribute('aria-pressed', i === app.eventIndex && !app.run.on));
  }
}
