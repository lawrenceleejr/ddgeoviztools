// The page's own options, for a laptop or a phone: everything the in-headset
// panel does, plus what only a flat screen needs. Text and hairlines.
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
  'Along the beam': [2.4, 1.6, 18],
  Above: [0.6, 18.4, 0],
  Collision: [2.3, 1.7, 1.5],
  'The tunnel': [7.5, 3.4, 27],
};

export class Options {
  constructor(app) {
    this.app = app;
    this.root = $('options');

    $('cuts').append(...[0, 45, 90, 135, 180].map((d) => el('button', { textContent: `${d}°`, value: d, onclick: () => app.setCut(d) })));

    this.checks = [];
    const check = (where, label, get, set, color) => {
      const box = el('input', { type: 'checkbox', onchange: () => set(box.checked) });
      if (color) box.style.accentColor = color;
      $(where).append(el('label', {}, box, label));
      this.checks.push([box, get]);
    };
    app.groups.forEach((g, i) => check('parts', g.label, () => app.shown[i], () => app.toggleGroup(i), `rgb(${g.rgb})`));
    check('parts', 'Accelerator', () => app.showLattice, () => app.toggleLattice(), 'rgb(116, 128, 146)');
    check('parts', 'Event', () => app.showEvent, () => app.toggleEvent(), '#edd2a4');
    check('parts', 'Labels', () => app.showLabels, () => app.toggleLabels());
    check('turning', 'Turn slowly', () => app.orbit.autoRotate, (on) => { app.orbit.autoRotate = on; });
    check('picture', 'Depth of field and glow', () => app.lensOn, (on) => app.setLens(on));
    check('picture', 'Full lighting', () => app.fine, (on) => app.setFine(on));
    check('picture', 'Light and dust in the air', () => app.studio.haze, (on) => app.setHaze(on));
    const all = (on) => app.groups.forEach((_, i) => { if (app.shown[i] !== on) app.toggleGroup(i); });
    $('all').onclick = () => all(true);
    $('none').onclick = () => all(false);
    $('views').append(...Object.entries(VIEWS).map(([name, at]) => el('button', { textContent: name, onclick: () => app.view(at) })));
    $('replay').onclick = () => app.showCurrent();
    $('save').onclick = () => app.savePicture();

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
      if (e.target.matches?.('textarea')) return;
      if (e.key === 'o' && !document.documentElement.classList.contains('embed')) this.toggle();
      if (e.key === 'f') app.fullScreen();
      if (e.key === 'm') app.music.toggle();
      if (e.key === 'r') app.resetCamera();
    });
  }

  get isOpen() { return !this.root.hidden; }

  toggle(on = !this.isOpen) {
    if (on === this.isOpen || (on && this.app.tour.on)) return;
    this.root.hidden = !on;
    document.body.classList.toggle('options', on);
    $('open').setAttribute('aria-expanded', on);
    $('copied').textContent = '';
    (on ? $('close') : $('open')).focus({ preventScroll: true, focusVisible: false });
    this.app.resize();
  }

  /** Screen that words cover, so the detector can sit in the middle of the rest:
   *  pixels on the right (negative: on the left), at the bottom, and at the top. */
  get covered() {
    if (this.app.tour.on) {
      const box = $('tour').getBoundingClientRect();
      return innerWidth > innerHeight ? [-box.right, 0, 0] : [0, innerHeight - box.top, document.querySelector('.title').getBoundingClientRect().bottom];
    }
    if (!this.isOpen) return [0, 0, 0];
    const { width, height } = this.root.getBoundingClientRect();
    return width < innerWidth - 1 ? [width, 0, 0] : [0, height, 0];
  }

  sync() {
    const { app } = this;
    for (const [box, get] of this.checks) box.checked = get();
    for (const b of $('cuts').children) b.setAttribute('aria-pressed', Number(b.value) === app.cut);
    if (this.listed !== app.events) {
      this.listed = app.events;
      $('events').replaceChildren(...app.events.map((e, i) => el('tr', {},
        el('td', {}, el('button', { textContent: e.view.event.title || e.name, onclick: () => app.stepEvent(i - app.eventIndex) })),
        el('td', { textContent: e.view.event.tracks }),
        el('td', { textContent: e.view.event.energy.toFixed(0) }))));
    }
    [...$('events').rows].forEach((r, i) => r.cells[0].firstChild.setAttribute('aria-pressed', i === app.eventIndex));
  }
}
