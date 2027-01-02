// test-vr.mjs — drive the built VR page through an emulated Quest 3 (Meta's
// IWER runtime) and check what a person in the headset would notice.
//
//   npm run build && npm run vr:test [-- --only grab] [--shard 1/3] [--shots dir]
//
// The emulator covers sessions, poses, buttons and frames. It says nothing
// about the headset's GPU: read the frame rate off the panel on the device.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (k) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : undefined);
const IWER = fileURLToPath(new URL('../node_modules/iwer/build/iwer.min.js', import.meta.url));
const shots = opt('shots');
if (shots) mkdirSync(shots, { recursive: true });

const server = await preview({ root: fileURLToPath(new URL('..', import.meta.url)), preview: { port: 4179, strictPort: false }, logLevel: 'error' });
const URL_ = `${server.resolvedUrls.local[0]}vr/`;
/** Tests that run side by side have a browser each: in one, all pages draw through one process,
 *  and a page with much to draw keeps the others waiting. */
const launch = () => chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist',
    '--disable-features=LocalNetworkAccessChecks'], // another site may frame this local server
});

function check(ok, what) { if (!ok) throw new Error(what); }
const near = (a, b, tol, what) => check(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);

/** Helpers that run inside the page. */
function inPage() {
  window.t = {
    frames: (n = 3) => new Promise((done) => {
      const from = app.stats.frames + app.tests;
      const poll = () => (app.stats.frames + app.tests - from >= n ? done() : setTimeout(poll, 5));
      poll();
    }),
    /** The same on the flat page, which has its own. */
    turns: (n = 3) => new Promise((done) => {
      let last = app.last;
      const poll = () => { if (app.last !== last) { last = app.last; n--; } if (n > 0) setTimeout(poll, 5); else done(); };
      poll();
    }),
    /** Stretch the page's clock, so a tap is a tap however slow this machine. */
    slowClock() { const now = performance.now.bind(performance); const t0 = now(); performance.now = () => t0 + (now() - t0) / 50; },
    /** Midpoint of the two eyes: three.js sets its combined camera behind them. */
    eye: () => {
      const [e, r] = app.renderer.xr.getCamera().cameras.map((c) => c.matrixWorld.elements);
      return { x: (e[12] + r[12]) / 2, y: (e[13] + r[13]) / 2, z: (e[14] + r[14]) / 2, fx: -e[8], fy: -e[9], fz: -e[10] };
    },
    async tap(hand, id) { const c = xrd.controllers[hand]; c.updateButtonValue(id, 1); await t.frames(); c.updateButtonValue(id, 0); await t.frames(); },
    /** Point a controller at a panel button from where the hand is. */
    aim(hand, id) {
      const b = app.panel.targets.find((q) => q.id === id);
      const w = app.panel.position.clone().set((b.x + b.w / 2 - 280) / 1000, (app.panel.canvas.height / 4 - b.y - b.h / 2) / 1000, 0).applyMatrix4(app.panel.matrixWorld);
      const local = w.applyMatrix4(app.rig.matrixWorld.clone().invert());
      const from = { x: hand === 'right' ? 0.2 : -0.2, y: 1.2, z: -0.1 };
      t.point(xrd.controllers[hand], from, local);
    },
    point(input, from, to) {
      const m = app.world.matrix.clone().lookAt(app.head.clone().set(from.x, from.y, from.z), app.head.clone().set(to.x, to.y, to.z), app.head.clone().set(0, 1, 0));
      const q = app.headQuat.clone().setFromRotationMatrix(m);
      input.position.set(from.x, from.y, from.z);
      input.quaternion.set(q.x, q.y, q.z, q.w);
    },
    world: () => { const e = app.world.matrix.elements; return { x: e[12], y: e[13], z: e[14], s: Math.hypot(e[0], e[1], e[2]) }; },
  };
}

/** Press those buttons of the panel one after another. All but those which have tests of their own: the tour, the ride, a run, the collision. */
async function panelButtons(which, many, want) {
  const page = await open();
  await enter(page);
  const ids = (await page.evaluate(() => app.panel.targets.map((b) => b.id))).filter((id) => !['exit', 'hide', 'tour', 'physics', 'micro', 'ride'].includes(id) && which(id));
  const r = await page.evaluate(async (ids) => {
    const press = async (id) => {
      t.aim('right', id); await t.frames();
      if (app.panel.hover?.id !== id) throw new Error(`pointing at ${id} found ${app.panel.hover?.id}`);
      await t.tap('right', 'trigger');
    };
    for (const id of ids) await press(id);
    const after = { shown: app.shown.join(), ev: app.showEvent, lab: app.showLabels, cut: app.cut, scale: app.scaleName, i: app.eventIndex };
    await press('hide');
    return { after, hidden: !app.panel.visible };
  }, ids);
  check(ids.length >= many, `only ${ids.length} buttons: ${ids}`); // none is forgotten
  check(JSON.stringify(r.after) === JSON.stringify(want), JSON.stringify(r.after));
  check(r.hidden, 'panel did not hide');
  clean(page);
  return `${ids.length + 1} buttons`;
}

const here = new AsyncLocalStorage(); // the browser of a test, and what it opened there

async function open({ at = URL_, sw = 'block', route, full = !!shots, query = '?nolens', phone = false, headset = true, motion = 'reduce', agent } = {}) {
  const { browser, contexts } = here.getStore();
  const context = await browser.newContext({ ...(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 640, height: 400 } }), serviceWorkers: sw, reducedMotion: motion });
  const page = await context.newPage();
  contexts.push(context);
  page.setDefaultTimeout(20000);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  if (route) await route(page);
  if (headset) {
    await page.addInitScript({ path: IWER });
    await page.addInitScript(() => {
      window.xrd = new IWER.XRDevice(IWER.metaQuest3, {});
      xrd.installRuntime({ forceInstall: true });
    });
  }
  if (agent) await page.addInitScript(([name, formFactors]) => { // the emulator brings a name of its own
    Object.defineProperty(navigator, 'userAgent', { get: () => name, configurable: true });
    Object.defineProperty(navigator, 'userAgentData', { value: { mobile: formFactors[0] === 'Mobile', getHighEntropyValues: async () => ({ formFactors }) } });
  }, agent);
  // Software drawing is slow. This reaches reloads and embedded frames too, so
  // that no page a test opens by itself starves the others.
  if (!full) await page.addInitScript(() => Object.defineProperty(window, 'devicePixelRatio', { get: () => 0.25 }));
  await page.addInitScript(inPage);
  await page.goto(`${at}${query}`, { timeout: 45000 }); // as in `again`: others may be loading, too
  // Alone a page is ready in 2 s, but beside others it compiles its shaders on a share of a core.
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 45000 });
  await page.evaluate((full) => {
    // Software rendering is far slower than 250 ms a frame at times, which the
    // app rightly does not count; count every frame here instead.
    app.tests = 0;
    if (!app.input) return;
    // Most checks are about behaviour, not pixels. Drawing the detector in
    // software would stretch a 100 ms tap past the 300 ms that makes it a hold.
    app.detector.visible = full;
    app.studio.visible = full;
    app.lattice.visible = full;
    for (const m of app.bib.children) m.visible = full; // thousands of specks, for seconds
    // Baking the light takes 48 drawings of the detector; it has a test of its own.
    if (!full) { app.shadow.update = () => {}; app.bake.step = () => {}; }
    const resize = app.resize.bind(app);
    app.resize = () => { resize(); if (full || app.renderer.xr.isPresenting) return; app.renderer.setPixelRatio(1); app.renderer.setSize(160, 100, false); };
    app.resize();
    const update = app.input.update;
    app.input.update = function (...a) { app.tests++; return update.apply(this, a); };
  }, full);
  await settled(page);
  return page;
}

/** The controllers come after the page is ready. A page that is left meanwhile reports that they were cut off. */
const settled = (page) => page.evaluate(() => window.app?.gear);

/** Load the page once more, with as much time as it had the first time. */
async function again(page) {
  await page.reload({ timeout: 45000 });
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 45000 });
  await settled(page);
}

async function enter(page, id = 'vr') {
  await page.click(`#${id}`);
  await page.waitForFunction(() => app.renderer.xr.isPresenting && !app.pending && app.panel.visible);
  await page.evaluate(() => t.frames(2));
}
const clean = (page) => check(!page.errors.length, `console errors: ${page.errors.join(' | ')}`);

/** For the tests of what happens when something throws. */
const mistakes = (page) => ({
  /** `n` times: in a step, or in the middle of a drawing. */
  trip: (where, n = 1) => page.evaluate(async ([where, n]) => {
    const { renderer, camera, scene, labels, plate } = app;
    const now = () => [renderer.xr.isPresenting, scene.background, camera.layers.mask, renderer.autoClear, renderer.getRenderTarget(), plate.back.visible, ...plate.parts.map((p) => p.visible)];
    const was = now();
    const name = `trip ${Math.random()}`; // each is reported once
    let left = n;
    const boom = () => { if (left > 0) { left--; throw new Error(name); } };
    const { update } = labels; const { render } = renderer;
    if (where === 'step') labels.update = function (...a) { boom(); return update.apply(this, a); };
    else renderer.render = function (...a) { if (a[1] === camera) boom(); return render.apply(this, a); };
    const until = async (f) => { for (let i = 0; i < 400 && !f(); i++) { app.awake = 1; await new Promise((ok) => { setTimeout(ok, 10); }); } };
    await until(() => !left);
    const from = renderer.info.render.frame;
    await until(() => renderer.info.render.frame > from + 4 && !app.failed);
    labels.update = update; renderer.render = render;
    return { left, goes: renderer.info.render.frame > from + 4, same: now().map((x, i) => x === was[i]), failed: app.failed, error: document.getElementById('error').textContent };
  }, [where, n]),
  good: (r, what) => check(!r.left && r.goes && r.same.every(Boolean) && !r.failed && !r.error, `${what}: ${JSON.stringify(r)}`),
  logged(n, what) { const all = page.errors.splice(0); check(all.length === n && all.every((e) => /trip/.test(e)), `${what}: ${n} expected, logged ${JSON.stringify(all)}`); },
});

async function labelsWhole(cut, least) {
  const page = await open({ phone: true, full: true });
  const seen = await page.evaluate((cut) => {
    const { renderer, labels, scene, camera, detector } = app;
    renderer.setAnimationLoop(null);
    app.events.forEach((e) => { e.view.visible = false; });
    const gl = renderer.getContext();
    const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const shot = () => { renderer.render(scene, camera); const d = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d); return d; };
    const out = [];
    app.setCut(cut);
    app.shadow.update(renderer);
    for (let az = 0; az < 360; az += 40) {
      for (const el of [-15, 20, 60]) {
        const [a, b] = [(az * Math.PI) / 180, (el * Math.PI) / 180];
        camera.position.set(Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)).multiplyScalar(app.fitting());
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();
        for (let i = 0; i < 40; i++) labels.update(camera.position, 0.05);
        // The marks the labels leave, with the detector there and without it.
        const marks = [false, true].map((there, _, all) => {
          // The detector takes long to draw, and hides nothing where no label is.
          if (there && all.alone <= 100) return [0, 0];
          detector.visible = app.studio.visible = app.lattice.visible = there;
          labels.visible = false; const off = shot();
          labels.visible = true; const on = shot();
          let n = 0; let edge = 0;
          for (let k = 0; k < on.length; k += 4) if (on[k + 1] - off[k + 1] > 40) { n++; const x = (k / 4) % w; if (x < 1 || x > w - 2) edge++; }
          if (!there) all.alone = n;
          return [n, edge];
        });
        out.push({ cut, az, el, there: marks[1][0], alone: marks[0][0], edge: marks[0][1], end: labels.uniforms.uEnd.value * camera.position.z });
      }
    }
    return out;
  }, cut);
  const shown = seen.filter((s) => s.alone > 100);
  check(shown.length >= least && shown.length < seen.length - 3, `labels in ${shown.length} of ${seen.length} views`);
  for (const s of shown) check(s.there > 0.6 * s.alone && !s.edge && s.end > -1.01, JSON.stringify(s));
  clean(page);
  return `${shown.length} of ${seen.length} views have them`;
}

const tests = {
  async 'loads small, in few draw calls'() {
    const page = await open({ full: true });
    // For the seconds that the background shows there is a little more to draw.
    const busy = await page.evaluate(() => { app.renderer.setAnimationLoop(null); app.showCurrent(); for (let k = 1; k < 9; k++) app.frame(app.last + 50); return { ...app.renderer.info.render, bib: app.bib.visible }; });
    check(busy.bib && busy.calls >= 10 && busy.calls <= 12 && busy.triangles < 220000, `with background: ${JSON.stringify(busy)}`);
    await page.evaluate(() => { for (let k = 0; k < 100; k++) { app.last += 50; app.event && app.events[app.eventIndex].view.update(0.05); } app.frame(app.last + 50); });
    const r = await page.evaluate(() => ({ ...app.renderer.info.render, err: document.getElementById('error').textContent }));
    check(r.calls <= 9, `${r.calls} draw calls`);
    check(r.triangles < 200000, `${r.triangles} triangles`);
    const most = await page.evaluate(() => Math.max(...app.events.map((e) => e.view.children.reduce((n, c) => n + (c.geometry.index.count / 3) * (c.geometry.instanceCount < 1e9 ? c.geometry.instanceCount : 1), 0)))
      + app.detector.geometry.index.count / 3 + app.lattice.geometry.attributes.position.count / 3);
    check(most < 200000, `${most} triangles with the largest example`);
    check(!r.err, r.err);
    clean(page);
    return `${r.calls} draws, ${(r.triangles / 1000).toFixed(0)}k triangles`;
  },

  async 'head tracking moves both eyes'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      const a = t.eye();
      xrd.position.set(0.5, 1.9, -0.3);
      xrd.quaternion.set(0, Math.sin(0.25), 0, Math.cos(0.25));
      await t.frames();
      const b = t.eye();
      const [l, r] = app.renderer.xr.getCamera().cameras.map((c) => c.matrixWorld.elements.slice(12, 15));
      return { a, b, ipd: Math.hypot(l[0] - r[0], l[1] - r[1], l[2] - r[2]), turn: Math.acos(a.fx * b.fx + a.fy * b.fy + a.fz * b.fz) };
    });
    near(Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z), Math.hypot(0.5, 0.3), 0.05, 'head moved');
    near(r.b.y - r.a.y, 0.3, 0.05, 'head rose');
    near(r.turn, 0.5, 0.05, 'head turned');
    near(r.ipd, 0.063, 0.01, 'eye separation');
    clean(page);
  },

  async 'starts facing the detector, wherever the user stands'() {
    const page = await open();
    await page.evaluate(() => { xrd.position.set(1.4, 1.7, -2.1); xrd.quaternion.set(0, Math.sin(1.1), 0, Math.cos(1.1)); });
    await enter(page);
    const start = await page.evaluate(() => t.eye());
    near(start.x, 9.5, 0.1, 'x'); near(start.z, 4, 0.1, 'z'); near(start.y, 1.7, 0.1, 'eye height');
    check((start.fx * -9.5 + start.fz * -4) / Math.hypot(9.5, 4) > 0.98, 'not facing the detector');
    if (shots) await page.screenshot({ path: `${shots}/life.png` });
    // The headset's own recenter gesture.
    const again = await page.evaluate(async () => {
      xrd.position.set(-0.5, 1.6, 0.9); xrd.quaternion.set(0, 0, 0, 1);
      await t.frames();
      app.renderer.xr.getReferenceSpace().dispatchEvent(new Event('reset'));
      await t.frames();
      return t.eye();
    });
    near(again.x, 9.5, 0.1, 'x after recenter'); near(again.z, 4, 0.1, 'z after recenter');
    clean(page);
  },

  async 'opens closed, cuts the detector open with its slider, then collides'() {
    const look = () => { const c = document.getElementById('cut'); return { on: !!app.opening, cut: app.cut, slider: Number(c.value), at: Number(c.style.getPropertyValue('--at')), text: document.getElementById('cutval').textContent, event: app.events[app.eventIndex].view.visible, labels: app.labels.uniforms.uFade.value, step: c.step }; };
    // Time is given by hand, so that a slow machine sees every part.
    const start = async () => { const page = await open({ motion: 'no-preference' }); await page.evaluate(() => { app.renderer.setAnimationLoop(null); app.opening ??= null; if (!app.opening) app.open(); app.opening.t = 0; app.cutTo(0); window.go = (s) => { for (let k = 0; k < s * 100; k++) { if (app.opening) app.stepOpening(0.01); app.labels.update(app.camera.position, 0.01); } }; }); return page; };
    let page = await start();
    const seen = [await page.evaluate(look)];
    for (const s of [0.2, 0.3, 0.15, 0.4, 0.2]) { await page.evaluate((x) => go(x), s); seen.push(await page.evaluate(look)); }
    const [shut, , early, late, open_, last] = seen;
    check(shut.on && shut.cut === 0 && !shut.event && shut.labels === 0, `closed: ${JSON.stringify(shut)}`);
    check(early.cut > 5 && late.cut > early.cut + 10 && Math.abs(open_.cut - 90) < 0.1 && open_.on && !open_.event, `cut open: ${JSON.stringify(seen.map((s) => s.cut))}`);
    check(seen.every((s) => Math.abs(s.slider - s.cut) < 0.01 && Math.abs(s.at - s.cut / 180) < 0.001 && s.text === `${Math.round(s.cut)}°`), `slider: ${JSON.stringify(seen)}`);
    check(last.cut === 90 && !last.on && last.event && last.step === '15', `collision: ${JSON.stringify(last)}`);
    await page.evaluate(() => go(0.5));
    check((await page.evaluate(look)).labels === 1, 'labels');
    clean(page);
    // Whoever takes the slider has it; whoever starts the tour gets the tour.
    page = await start();
    await page.evaluate(() => { go(0.6); document.getElementById('cut').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); });
    const taken = await page.evaluate(look);
    check(!taken.on && taken.event && taken.cut > 0 && taken.cut < 90 && taken.cut % 15 === 0 && taken.slider === taken.cut, `taken: ${JSON.stringify(taken)}`);
    page = await start();
    const tour = await page.evaluate(() => { go(0.8); app.tour.start(); return [app.tour.on, app.cut, app.opening, app.tour.saved.cut].join(); });
    check(tour === 'true,90,,90', `tour: ${tour}`);
    clean(page);
  },

  async 'on a phone a hand shows how to turn the view, until someone does'() {
    const begin = async (o) => {
      const page = await open({ phone: true, motion: 'no-preference', ...o });
      await page.evaluate(() => {
        app.renderer.setAnimationLoop(null);
        app.orbit.autoRotate = false;
        app.setCut(90);
        app.guide.visible = false;
        app.teach();
        window.go = (s) => { for (let k = 0; k < s * 50 - 0.01; k++) app.stepGuide(0.02); };
        window.look = () => { const u = app.guide.material.uniforms; return { on: app.guide.visible, show: u.uShow.value, x: app.guide.x, lift: u.uLift.value, span: u.uSpan.value, az: Math.atan2(app.camera.position.x - app.orbit.target.x, app.camera.position.z - app.orbit.target.z), h: innerHeight }; };
      });
      return page;
    };
    let page = await begin();
    const r = await page.evaluate(() => { const out = [look()]; go(app.guide.wait + 0.02); for (const s of [0.3, 1.4, 0.9, 3]) { go(s); out.push(look()); } return out; });
    const [before, coming, right, left, after] = r;
    check(!before.on && coming.on && coming.lift > 0.9 && coming.x === 0 && right.show === 1 && left.show === 1 && !after.on, `shown: ${JSON.stringify(r)}`);
    check(right.lift === 0 && right.span > 0.15 && right.span < 0.25 && right.x > 20 && left.x < -20, `on the arc: ${JSON.stringify(r)}`);
    for (const s of [right, left]) { const turn = ((before.az - s.az) * Math.sign(s.x) * 180) / Math.PI; check(turn > 2 && turn < 8, `the view turns ${turn.toFixed(1)}° with the finger`); }
    check(Math.abs(after.az - before.az) < 1e-6, 'the view is not back');
    // It is drawn, near the middle and clear of the controls.
    const drawn = await page.evaluate(() => {
      const read = () => { app.draw(false); const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; const g = c.getContext('2d'); g.drawImage(app.renderer.domElement, 0, 0, c.width, c.height); return g.getImageData(0, 0, c.width, c.height).data; };
      const top = document.querySelector('footer').getBoundingClientRect().top;
      const a = read();
      app.guide.start(top, true);
      go(1);
      const b = read();
      const box = [1e9, 1e9, 0, 0];
      let n = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 40) { const x = (i / 4) % innerWidth, y = Math.floor(i / 4 / innerWidth); n++; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      return { n, box, top, w: innerWidth };
    });
    check(drawn.n > 1500 && drawn.box[0] > 20 && drawn.box[2] < drawn.w - 20 && drawn.box[3] < drawn.top, `drawn: ${JSON.stringify(drawn)}`);
    clean(page);
    page = await begin();
    check(await page.evaluate(() => { go(app.guide.wait + 1.5); const on = app.guide.visible; document.getElementById('gl').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); go(0.5); app.teach(); go(6); return on && !app.guide.visible; }), 'it stays after a touch');
    page = await open({ motion: 'no-preference' });
    check(await page.evaluate(() => { app.setCut(90); app.teach(); return !(app.guide.wait > 0); }), 'a hand on a laptop');
  },

  async 'pushing on where the zoom ends breaks through to the collision'() {
    const page = await open({ motion: 'no-preference' });
    await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      app.hold();
      app.camera.position.setLength(0.3);
      window.T = app.last;
      const draw = app.draw;
      window.run = (s, wheel = 0) => {
        app.draw = () => {};
        for (let i = 0; i < s * 25 - 0.01; i++) {
          if (wheel) app.renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY: wheel, clientX: 300, clientY: 200, cancelable: true }));
          app.frame(T += 40);
        }
        app.draw = draw;
        app.draw(false);
        const { inside, orbit } = app;
        return { on: inside.on, going: !!inside.going, pressed: inside.pressed, d: orbit.getDistance(), max: orbit.maxDistance, near: app.camera.near, ring: document.getElementById('press').classList.contains('on'), shown: !document.getElementById('inside').hidden, head: document.getElementById('i-head').textContent, veil: Number(document.getElementById('veil').style.opacity) };
      };
    });
    // One hard flick from further out only arrives there.
    const flick = await page.evaluate(() => { run(0.6, -400); return run(1.2); });
    check(!flick.on && !flick.going && flick.ring && Math.abs(flick.d - 0.06) < 0.002 && flick.near < 0.02, `after a flick: ${JSON.stringify(flick)}`);
    // A little push gives, and springs back.
    const [bit, back] = await page.evaluate(() => [run(0.32, -100), run(4)]);
    check(!bit.going && bit.pressed > 0.15 && bit.d < 0.055 && back.pressed < 0.01 && Math.abs(back.d - 0.06) < 0.002, `a little: ${JSON.stringify([bit, back])}`);
    const hard = await page.evaluate(() => { run(1.6, -100); return run(3); });
    check(hard.on && !hard.going && hard.shown && hard.veil === 0 && hard.d > 3 && hard.head === 'Two Higgs Bosons' && !hard.ring, `through: ${JSON.stringify(hard)}`);
    // The buttons go through the events, and it is drawn.
    const next = await page.evaluate(() => { app.stepEvent(2); const r = run(4); r.names = app.inside.quanta.names.list.filter((l) => l.show > 0.9).length; return r; });
    // The sentences come when asked for, and the diagram makes room.
    const words = await page.evaluate(() => {
      const [p, b, box] = ['i-text', 'i-more', 'inside'].map((id) => document.getElementById(id));
      const at = () => [p.offsetHeight, b.textContent, box.getBoundingClientRect().top];
      const out = [at()];
      b.click(); run(1); out.push(at());
      b.click(); run(1); out.push(at());
      return out;
    });
    check(words[0][0] === 0 && words[1][0] > 40 && words[1][1] === 'Less' && words[1][2] < words[0][2] - 40 && words[2].join() === words[0].join() && words[0][1] === 'More info', `words: ${JSON.stringify(words)}`);
    check(next.head === 'A Higgs Boson to Two Photons' && next.names >= 9, `next: ${JSON.stringify(next)}`);
    const seen = await page.evaluate(() => {
      const read = () => { app.draw(false); const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; const g = c.getContext('2d'); g.drawImage(app.renderer.domElement, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
      const a = read();
      app.inside.quanta.spread.visible = false;
      const b = read();
      app.inside.quanta.spread.visible = true;
      let n = 0;
      for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 16) n++;
      return n;
    });
    check(seen > 300, `drawn: ${seen} pixels`);
    // Pulling back out leaves, as the button and Escape do.
    const out = await page.evaluate(() => { run(1.6, 160); return run(3); });
    check(!out.on && !out.shown && out.max === 40 && out.d > 0.5 && out.veil === 0, `out: ${JSON.stringify(out)}`);
    for (const how of ['button', 'Escape', 'reset', 'tour']) {
      const r = await page.evaluate((how) => {
        app.inside.enter();
        const there = run(2.5);
        if (how === 'button') document.getElementById('i-end').click();
        if (how === 'Escape') dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        if (how === 'reset') document.getElementById('reset').click();
        if (how === 'tour') app.tour.start();
        return [there.on, run(3)];
      }, how);
      check(r[0] && !r[1].on && !r[1].shown && r[1].veil === 0 && r[1].d > 0.5, `${how}: ${JSON.stringify(r)}`);
    }
    clean(page);
  },

  async 'the tour, a run or VR started during the dive does not end inside the collision'() {
    const page = await open({ motion: 'no-preference' });
    for (const [what, button] of [['tour', 'explore'], ['run', 'physics'], ['vr', 'vr']]) {
      const dive = await page.evaluate(async (button) => {
        if (app.opening) app.setCut(90);
        app.inside.enter();
        for (let i = 0; i < 400 && !(Number(document.getElementById('veil').style.opacity) > 0); i++) await new Promise((ok) => { setTimeout(ok, 5); });
        const { on, going } = app.inside;
        document.getElementById(button).click();
        return !on && !!going;
      }, button);
      check(dive, `${what}: it was not on its way`);
      if (what === 'vr') await page.waitForFunction(() => app.renderer.xr.isPresenting && !app.pending);
      await page.waitForTimeout(900);
      const r = await page.evaluate(() => [app.inside.on, !!app.inside.going, document.getElementById('inside').hidden, Number(document.getElementById('veil').style.opacity), app.orbit.enableZoom, app.stage === app.scene, app.tour.on, app.run.on].join());
      check(r === `false,false,true,0,true,true,${what === 'tour'},${what === 'run'}`, `${what}: ${r}`);
      await page.evaluate(() => { app.tour.end(); app.run.end(); app.exit(); });
    }
    clean(page);
  },

  async 'on a phone one finger zooms after a tap, as in a maps app'() {
    const page = await open({ phone: true, query: '?lens' });
    const cdp = await page.context().newCDPSession(page);
    let at = Date.now() / 1000; // the times are given, however slow the machine
    const touch = (type, pts, wait = 0.02) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })), timestamp: (at += wait) });
    await page.evaluate(() => { app.hold(); app.orbit.enableDamping = false; });
    const state = () => page.evaluate(() => ({ d: app.orbit.getDistance(), turn: app.orbit.getAzimuthalAngle(), tilt: app.orbit.getPolarAngle(), subject: !!app.subject || !!app.tap, grip: !!app.grip, rotate: app.orbit.touches.ONE === 0 }));
    const drag = async (gap, y, way, second) => {
      await page.evaluate(() => { app.camera.position.setLength(14); app.subject = null; });
      await touch('touchStart', [[200, y]], 1); await touch('touchEnd', [], 0.06);
      await touch('touchStart', [[204, y + 5]], gap);
      for (let k = 1; k <= 10; k++) await touch('touchMove', [[204 + k, y + 5 + way * 15 * k]]);
      if (second) {
        await touch('touchStart', [[214, y + 5 + way * 150], [260, y + 5 + way * 150]]);
        for (let k = 1; k <= 6; k++) await touch('touchMove', [[214, y + 5 + way * 150], [260 + 10 * k, y + 5 + way * 150]]);
      }
      await touch('touchEnd', []);
      await page.waitForTimeout(150);
      return state();
    };
    const was = await state();
    check(await page.evaluate(() => app.nearer) === 1, 'not an iPhone');
    const down = await drag(0.12, 400, 1);
    near(down.d, 14 * Math.exp(-135 / 150), 0.3, 'down brings it closer');
    const up = await drag(0.12, 500, -1);
    near(up.d, 14 * Math.exp(135 / 150), 0.8, 'up takes it away');
    await page.evaluate(() => { app.nearer = -1; });
    near((await drag(0.12, 500, -1)).d, down.d, 0.05, 'on an iPhone up brings it closer');
    for (const r of [down, up]) check(Math.abs(r.turn - was.turn) < 1e-3 && Math.abs(r.tilt - was.tilt) < 1e-3 && !r.subject && !r.grip && r.rotate, `it did more than zoom: ${JSON.stringify([was, r])}`);
    const two = await drag(0.12, 500, -1, true);
    check(two.d < down.d * 0.8, `a second finger makes it a pinch: ${down.d} → ${two.d}`);
    // Later than that the finger turns the view, as ever.
    const late = await drag(0.6, 400, 1);
    near(late.d, 14, 0.05, 'a touch long after a tap zoomed');
    check(Math.abs(late.tilt - was.tilt) > 0.1, 'and did not turn the view');
    // At the closest, more of it breaks through.
    await page.evaluate(() => { app.camera.position.setLength(0.062); });
    await page.waitForTimeout(100);
    for (let i = 0; i < 4 && !(await page.evaluate(() => app.inside.on)); i++) {
      await touch('touchStart', [[200, 650]], 1); await touch('touchEnd', [], 0.06);
      await touch('touchStart', [[200, 650]], 0.1);
      for (let y = 630; y > 150; y -= 20) { await touch('touchMove', [[200, y]]); await page.waitForTimeout(20); }
      await page.waitForTimeout(150);
      await touch('touchEnd', []);
      await page.waitForTimeout(100);
    }
    check(await page.evaluate(() => app.inside.on), 'one finger did not push through');
    clean(page);
  },

  async 'on a phone two fingers push through, and the picture there can be saved'() {
    const page = await open({ phone: true });
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, half) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: half ? [[195 - half, 400], [195 + half, 400]].map(([x, y], id) => ({ x, y, id })) : [] });
    await page.evaluate(() => { app.hold(); app.camera.position.setLength(0.062); });
    const state = () => page.evaluate(() => ({ on: app.inside.on, pressed: app.inside.pressed, d: app.camera.position.length() }));
    const pinch = async () => {
      await touch('touchStart', 25);
      for (let h = 30; h <= 170; h += 10) { await touch('touchMove', h); await page.waitForTimeout(25); }
    };
    for (let i = 0; i < 4 && !(await state()).on; i++) { await pinch(); await page.waitForTimeout(200); await touch('touchEnd'); await page.waitForTimeout(100); }
    const r = await state();
    check(r.on, `two fingers: ${JSON.stringify(r)}`);
    const size = await page.evaluate(async () => {
      app.stills = { ...app.stills, short: 500, long: 1000, views: 3, most: 3 };
      let got;
      app.hand = (f) => { got = f; };
      await app.savePicture();
      const b = await createImageBitmap(got);
      return [b.width, b.height, got.size, app.inside.on];
    });
    check(size[0] >= 390 && size[2] > 2000 && size[3], `picture: ${size}`);
    const words = await page.evaluate(() => { const a = document.getElementById('inside').getBoundingClientRect(); const f = document.querySelector('footer').getBoundingClientRect(); return [a.top, a.bottom, f.top, a.right, innerWidth]; });
    check(words[0] > 200 && words[1] <= words[2] && words[3] <= words[4], `words: ${words}`);
    clean(page);
  },

  async 'two beams meet at the origin, and there it flashes'() {
    let page = await open({ motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      app.orbit.autoRotate = false;
      let hits = 0;
      app.collide = () => { hits++; };
      const front = app.lattice.material.uniforms.uFront;
      const gl = app.renderer.getContext();
      let T = app.last;
      // The brightest pixel at the middle of the picture, where the origin is.
      const see = () => {
        const { width: w, height: h } = app.renderer.domElement;
        app.draw(false);
        const px = new Uint8Array(4 * 25);
        gl.readPixels(Math.round(w / 2 + app.shift[0] * w / innerWidth) - 2, Math.round(h / 2 - app.shift[1] * h / innerHeight) - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return { at: front.value, hits, beams: app.beams.visible, light: Math.max(...px.filter((_, i) => i % 4 < 3)) };
      };
      const go = (s) => { for (let i = 0; i < Math.round(s / 0.02); i++) app.frame((T += 20)); return see(); };
      app.stepEvent(1);
      app.events[1].view.children.forEach((c) => { c.visible = false; }); // only the light of the beams
      const out = [go(0.1), go(0.44), go(0.1), go(2)];
      // Stepping on before they meet: only the last one collides.
      app.stepEvent(1); go(0.3); app.stepEvent(1); out.push(go(0.8));
      // Nothing without an event.
      app.toggleEvent(); out.push(go(0.8)); app.toggleEvent(); go(3);
      return out;
    });
    const [far, close, flash, after, next, off] = r;
    check(far.at < -5 && far.beams && far.hits === 0, `on the way: ${JSON.stringify(far)}`);
    check(close.at > -1 && close.at < 0 && close.hits === 0, `about to meet: ${JSON.stringify(close)}`);
    check(flash.at > 0 && flash.at < 0.5 && flash.hits === 1 && flash.light > 200 && flash.light > far.light + 60, `flash: ${JSON.stringify([far, flash])}`);
    check(!after.beams && after.hits === 1 && after.light < flash.light - 60, `after: ${JSON.stringify(after)}`);
    check(next.hits === 2 && !off.beams && off.hits === 2, `next: ${JSON.stringify([next, off])}`);
    clean(page);
    // With less motion asked for, the collision happens at once, without beams or flash.
    page = await open();
    const calm = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      let hits = 0;
      app.collide = () => { hits++; };
      app.stepEvent(1);
      const now = hits;
      app.frame(app.last + 20);
      return [now, app.beams.visible, app.lattice.material.uniforms.uKick.value].join();
    });
    check(calm === '1,false,0', `less motion: ${calm}`);
    clean(page);
  },

  async 'background comes with the beams, mostly in the ECal, and leaves the event behind'() {
    const page = await open({ motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      const hits = [...new Set(app.bib.children.map((m) => m.geometry))].flatMap(({ attributes: { aHit, aWhen } }) => Array.from({ length: aHit.count }, (_, i) => ({ r: Math.hypot(aHit.getX(i), aHit.getY(i)), z: Math.abs(aHit.getZ(i)), at: aWhen.getX(i), nozzle: aWhen.getY(i) })));
      const [inside, out] = [hits.filter((h) => h.nozzle), hits.filter((h) => !h.nozzle)];
      const barrel = out.filter((h) => h.r > 1.85 && h.r < 2.13 && h.z < 2.31);
      const endcap = out.filter((h) => h.z > 2.31 && h.z < 2.58 && h.r < 2.1);
      const ring = (a, b) => endcap.filter((h) => h.r >= a && h.r < b).length / (b * b - a * a); // per area
      const all = {
        nozzle: inside.length,
        others: out.length,
        stray: inside.filter((h) => h.z > 5.95 || h.r > (h.z < 1 ? 0.01 + 0.177 * (h.z - 0.06) : 0.176 + 0.0756 * (h.z - 1))).length,
        ecal: (barrel.length + endcap.length) / out.length,
        depth: [barrel.filter((h) => h.r < 1.95).length, barrel.filter((h) => h.r > 2.03).length],
        area: [ring(0.32, 0.6), ring(0.9, 1.2), ring(1.6, 2)],
        early: out.filter((h) => h.at < Math.hypot(h.r, h.z)).length / out.length,
        before: inside.filter((h) => h.at < 0).length / inside.length,
      };
      let T = app.last;
      const see = () => ({ t: app.events[app.eventIndex].view.t, bib: app.bib.visible, event: app.events[app.eventIndex].view.visible });
      const go = (s) => { for (let i = 0; i < Math.round(s / 0.05); i++) app.frame((T += 50)); return see(); };
      const { uSeed } = app.bib.uniforms;
      app.stepEvent(1);
      const seed = uSeed.value;
      const seen = [go(0.3), go(1.5), go(3.4)];
      app.stepEvent(1);
      const again = [uSeed.value !== seed, go(0.3).bib];
      app.toggleEvent();
      return { all, seen, again, off: go(0.3).bib };
    });
    const { all, seen } = r;
    check(all.nozzle > all.others && !all.stray && all.before > 0.9, `nozzles: ${JSON.stringify(all)}`);
    check(all.ecal > 0.8 && all.depth[0] > 8 * all.depth[1] && all.area[0] > 3 * all.area[1] && all.area[1] > 3 * all.area[2], `where it lands: ${JSON.stringify(all)}`);
    check(all.early > 0.95, `later than the products of the collision: ${JSON.stringify(all)}`);
    check(seen[0].t < 0 && seen[0].bib && seen[1].bib && !seen[2].bib && seen[2].event && seen[2].t < 5, `when: ${JSON.stringify(seen)}`);
    check(r.again.join() === 'true,true' && !r.off, `again: ${JSON.stringify(r)}`);
    clean(page);
    return `${(100 * all.ecal).toFixed(0)} % of the hits outside the nozzles are in the ECal`;
  },

  async 'the flash never blinds, however close one is'() {
    const page = await open({ full: true, motion: 'no-preference' });
    const seen = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      app.orbit.autoRotate = false;
      app.renderer.setPixelRatio(1);
      app.renderer.setSize(160, 100, false);
      const gl = app.renderer.getContext();
      let T = app.last;
      return [0, 5, 2, 0.8, 0.3].flatMap((d) => {
        if (d) app.camera.position.setLength(d);
        app.showCurrent();
        const front = app.lattice.material.uniforms.uFront;
        // On to the brightest moment. Only that is drawn: all pages of a run share one
        // process for graphics, and a long row of whole pictures would hold up the others.
        while (front.value < 0) app.events[app.eventIndex].view.update(0.02);
        app.frame((T += 1));
        return [false, true].map((lens) => {
          app.draw(lens);
          const px = new Uint8Array(4 * 160 * 100);
          gl.readPixels(0, 0, 160, 100, gl.RGBA, gl.UNSIGNED_BYTE, px);
          let white = 0; let sum = 0;
          for (let i = 0; i < px.length; i += 4) { const l = Math.min(px[i], px[i + 1], px[i + 2]); sum += l; if (l > 225) white++; }
          return { d, lens, white: white / 16000, mean: sum / 16000 };
        });
      });
    });
    for (const s of seen) check(s.white > 0 && s.white < 0.02 && s.mean < 130, `white-out: ${JSON.stringify(s)}`);
    clean(page);
    return `at most ${(100 * Math.max(...seen.map((s) => s.white))).toFixed(1)} % of the picture is white`;
  },

  async 'the options end with the credits'() {
    for (const phone of [false, true]) {
      const page = await open({ phone });
      const r = await page.evaluate(async () => {
        app.options.toggle(true);
        const box = document.querySelector('#options .scroll');
        box.scrollTop = box.scrollHeight;
        const logo = box.querySelector('section:last-child > a:last-child img');
        await logo.decode();
        const [c, d] = [logo.getBoundingClientRect(), box.getBoundingClientRect()];
        const nsf = [logo.naturalWidth, c.width, c.height, c.bottom <= d.bottom + 1 && c.top >= d.top, logo.alt, logo.parentElement.href].join();
        const [tools, p] = box.querySelectorAll('section:last-child p.dim');
        const [a, b] = [p.getBoundingClientRect(), box.getBoundingClientRect()];
        const links = (e) => [...e.querySelectorAll('a')].map((l) => l.textContent).join();
        return { nsf, text: p.textContent, tools: links(tools), links: [...p.querySelectorAll('a')].map((l) => l.href), seen: a.top >= b.top && a.bottom <= b.bottom + 1 && a.right <= innerWidth && tools.getBoundingClientRect().right <= innerWidth && box.scrollWidth <= box.clientWidth };
      });
      check(r.nsf === '192,64,64,true,U.S. National Science Foundation,https://www.nsf.gov/', r.nsf);
      check(/Lawrence Lee/.test(r.text) && r.tools === 'k4geo,DD4hep,pyg4ometry,MINT,T. Holmes and L. Lee, arXiv:2508.06239,three.js,Claude,WebXR Input Profiles,Cloudflare Web Analytics,on GitHub' && r.seen && r.links.join() === 'https://cern.ch/larry,https://www.muoncollider.us/', JSON.stringify(r));
      clean(page);
    }
  },

  async 'charge is conserved wherever particles meet'() {
    const page = await open({ phone: true });
    const bad = await page.evaluate(() => {
      const Q = { 'mu-': -1, 'mu+': 1, 'e-': -1, 'e+': 1, b: -1 / 3, bbar: 1 / 3, t: 2 / 3, tbar: -2 / 3, 'X-': -1, 'X+': 1, 'W-': -1, 'W+': 1, 'pi-': -1, 'pi+': 1, q: 2 / 3, qbar: -2 / 3 };
      const { quanta } = app.inside;
      const out = [];
      const names = app.events.map((e) => e.view.event.process);
      // The formula is set as mathematics, in its font, and fits.
      if (!document.fonts.check('20px "STIX Two Math"', '𝜇')) out.push('no font for the formulas');
      // Bars and tildes are close to their letters, for the browser has no say in it.
      const c = document.createElement('canvas').getContext('2d');
      c.font = '1000px "STIX Two Math"';
      ['𝑏', '𝑡', '𝑞', '𝑓', '𝜈', '𝑊', '𝐻'].forEach((letter, i) => {
        const [a, b] = [letter, String.fromCharCode(0xe000 + i)].map((s) => c.measureText(s));
        const more = b.actualBoundingBoxAscent - a.actualBoundingBoxAscent;
        if (Math.abs(a.width - b.width) > 1 || Math.abs(more - (i < 5 ? 100 : 250)) > 17) out.push(`accent on ${letter}: ${more}`);
      });
      if (document.querySelectorAll('#r-chart math').length !== 9 || document.querySelector('#r-chart mover')) out.push('names in the histogram');
      app.inside.enter();
      names.forEach((_, i) => {
        app.stepEvent(i - app.eventIndex);
        const f = document.querySelector('#i-formula math');
        if (f?.namespaceURI !== 'http://www.w3.org/1998/Math/MathML' || /undefined/.test(f.textContent)) out.push(`formula ${i}: ${f?.textContent}`);
        const [a, b] = [f.getBoundingClientRect(), document.getElementById('inside').getBoundingClientRect()];
        if (a.width < 40 || a.right > b.right + 1) out.push(`formula ${i} is ${a.width} px wide, of ${b.width}`);
      });
      if (new Set(names).size !== 10 || names.includes('')) out.push(`events: ${names}`);
      const runs = new Set([...app.run.todo.map((k) => k[1]), ...app.run.pool.map(([, v]) => v.event.process)]);
      if (runs.size < 11) out.push(`a physics run has ${[...runs]}`);
      for (const p of [...names, ...runs, '']) {
        quanta.set(p);
        if (p && quanta.process.name === 'Two Muons Meet') out.push(`unknown: ${p}`);
        const at = {};
        for (const l of quanta.legs) for (const [v, sign, open] of [[l.from, -1, l.in], [l.to, 1, l.out || l.ball]]) {
          if (open) continue;
          const k = (at[v.toArray()] ??= { sum: 0, ids: [], n: 0 });
          k.sum += sign * (Q[l.id] ?? 0);
          k.ids.push(l.id);
        }
        for (const [k, { sum, ids }] of Object.entries(at)) {
          if (ids.length < 3) out.push(`${p}: only ${ids} at ${k}`);
          if (ids.includes('W+') && ids.includes('q')) continue; // two quarks of different kinds
          if (Math.abs(sum) > 1e-6) out.push(`${p}: ${ids} at ${k}: ${sum}`);
        }
      }
      return out;
    });
    check(!bad.length, bad.join('; '));
    clean(page);
  },

  async 'buttons step events and hide the panel'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      t.slowClock();
      const out = [];
      const see = () => out.push([app.eventIndex, app.cut, app.panel.visible].join());
      await t.tap('right', 'a-button'); see();
      await t.tap('right', 'b-button'); await t.tap('right', 'b-button'); see();
      await t.tap('left', 'y-button'); see();
      await t.tap('right', 'trigger'); see();
      return out;
    });
    const want = ['1,90,true', '9,90,true', '9,90,false', '9,90,true']; // back past the first is the last
    check(r.join(' ') === want.join(' '), r.join(' '));
    clean(page);
  },

  // Three, as each press takes ten frames: they can run on different machines.
  'every panel button works by pointing: the event, the cut, the scale, the sound': () => panelButtons((id) => !/^(whole|all|g\d|lattice|event|labels|home)$/.test(id), 13, { shown: Array(9).fill(true).join(), ev: true, lab: true, cut: 180, scale: 'table', i: 0 }),
  'every panel button works by pointing: what is shown': () => panelButtons((id) => /^(whole|all|g\d|lattice|event|labels|home)$/.test(id), 15, { shown: Array(9).fill(false).join(), ev: false, lab: false, cut: 90, scale: 'life', i: 0 }),

  async 'pointing at the panel, the whole detector goes and comes back with the parts that were chosen'() {
    const page = await open();
    await enter(page);
    const whole = await page.evaluate(async () => {
      app.place('life'); app.setCut(90); app.togglePanel(true); await t.frames();
      const press = async (id) => { t.aim('right', id); await t.frames(); await t.tap('right', 'trigger'); };
      const lit = () => app.detector.uniforms.uLit.value.map((x, i) => +(x * app.detector.uniforms.uShow.value[i] > 0)).join('');
      const out = [];
      await press('all'); out.push(lit());
      await press('g7'); out.push(lit());
      if (!app.showLabels) await press('labels');
      await press('whole'); out.push(lit(), app.labels.visible);
      await press('whole'); out.push(lit(), app.labels.visible);
      await press('whole'); await press('g7'); out.push(lit());
      return out.join();
    });
    check(whole === '111111111,111111101,000000000,false,111111101,true,111111111', `the whole detector: ${whole}`);
    clean(page);
  },

  async 'a physics run keeps the true rates, pauses to one event, and ends as it began'() {
    const page = await open({ motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      let T = app.last; let thuds = 0;
      app.collide = () => { thuds++; };
      app.draw = () => {};
      const go = (s) => { for (let i = 0; i < Math.round(s / 0.05); i++) app.frame((T += 50)); };
      const lit = () => app.run.pool.filter(([, v]) => v.visible).length;
      const words = (id) => document.getElementById(id).textContent;
      const out = {};
      document.querySelector('.press label').click(); // the words work the button too
      go(4);
      out.on = [app.bib.visible, app.soft.visible, app.beams.visible, app.events.some((e) => e.view.visible)].join();
      for (let i = 0; i < 24000; i++) app.run.step(0.05); // twenty minutes
      out.counts = [...app.run.counts];
      out.thuds = thuds - out.counts.reduce((a, b) => a + b);
      out.crossings = Number(words('r-crossings').replaceAll(',', ''));
      out.most = app.run.seen.length;
      dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
      // The ways to decay come as often as they do there, but each can be asked for.
      const ways = (kind, n, ...a) => { const c = {}; for (let i = 0; i < n; i++) { app.run.show(kind, ...a); const p = app.run.seen.at(-1).view.event.process; c[p] = (c[p] ?? 0) + 1 / n; } return c; };
      out.ways = [ways(1, 300)['WW>H>aa'] ?? 0, ways(1, 60, true)['WW>H>aa'], ways(0, 400)['WW>Z>mumu']];
      const at = app.run.time;
      go(0.5); out.fizzle = [app.bib.visible, app.soft.visible].join();
      go(8); out.paused = [app.bib.visible, app.soft.visible, app.beams.visible, lit(), app.run.time === at].join();
      // One that was asked for is shown and not counted.
      const before = app.run.counts.join();
      document.querySelectorAll('#r-chart button')[7].click();
      go(2);
      out.wimp = [lit(), before === app.run.counts.join(), /hypothetical/i.test(words('r-head')), /If it exists/.test(words('r-note')), app.event.lines.length > 20, app.event.hits.length < 60].join();
      out.axis = [...document.querySelectorAll('#r-chart .maybe')].map((e) => e.textContent).join();
      // The bracket is under the two names that are hypothetical, and over the word.
      app.options.toggle(true);
      const box = (q) => document.querySelector(q).getBoundingClientRect();
      const [w, h, svg, all] = [box('#r-chart button:nth-of-type(8)'), box('#r-chart button:nth-of-type(9)'), box('#r-chart .maybe svg'), box('#r-chart .maybe')];
      out.under = svg.top >= w.bottom - 1 && svg.left >= w.left - 1 && svg.right <= h.right + 1 && svg.width > 0.7 * (h.right - w.left) && all.bottom - svg.bottom >= 13;
      // For a screen reader: a name in words and the count, and a button whose name tells what it does.
      app.run.counts[5] = 12345; go(0.1);
      out.bars = [...document.querySelectorAll('#r-chart button')].map((b) => b.getAttribute('aria-label'));
      const play = document.getElementById('r-play');
      const icon = () => [play.getAttribute('aria-label'), play.hasAttribute('aria-pressed'), ...[...play.querySelectorAll('path')].map((p) => getComputedStyle(p).display !== 'none')].join();
      out.play = [icon()];
      app.options.toggle(false);
      app.run.play(); go(1); out.again = app.bib.visible;
      out.play.push(icon());
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      go(6);
      out.over = [app.run.on, lit(), app.bib.visible, app.events.filter((e) => e.view.visible).length, document.getElementById('run').hidden, document.getElementById('r-counts').hidden, document.body.className].join();
      return out;
    });
    check(r.on === 'true,true,true,false', `running: ${r.on}`);
    [938, 208, 105, 103, 8.2, 4.2, 0.8, 0.5, 0.3].forEach((mean, i) => near(r.counts[i], mean, 5 * Math.sqrt(mean) + 3, `events of kind ${i} in twenty minutes`));
    check(r.thuds === 0, `${r.thuds} more thuds than events`);
    near(r.crossings, 3612e4, 6e4, 'crossings');
    check(r.ways[0] < 0.04 && r.ways[1] > 0.05 && r.ways[2] > 0.005 && r.ways[2] < 0.12, `decays: ${r.ways}`);
    check(r.most >= 1 && r.most < 9, `${r.most} events at once`);
    check(r.fizzle === 'true,true' && r.paused === 'false,false,false,1,true', `paused: ${r.fizzle} then ${r.paused}`);
    check(r.wimp === '1,true,true,true,true,true' && r.axis === 'Hypothetical' && r.under, `a WIMP: ${r.wimp} ${r.axis} ${r.under}`);
    check(r.bars.length === 9 && r.bars.every((b) => /^[A-Z][\w -]+: \d+\. Show one$/.test(b)) && r.bars[5] === 'Top Quark Pair: 12345. Show one', `names of the bars: ${r.bars}`);
    check(r.play.join() === 'Resume the run,false,false,true,Pause the run,false,true,false', `the button to pause: ${r.play}`);
    check(await page.evaluate(() => document.getElementById('event').closest('[role=status]').textContent.includes('tracks')), 'the event is not announced');
    check(r.again && r.over === 'false,0,false,1,true,true,', `the end: ${JSON.stringify(r)}`);
    clean(page);
    return r.counts.join(' ');
  },

  async 'a physics run never flashes more than three times in a second'() {
    const page = await open({ motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      app.draw = () => {};
      let thuds = 0;
      app.collide = () => { thuds++; };
      const { run, light } = app;
      run.start();
      const { uFront } = light;
      const out = {};
      // Far too many, for a minute: each is counted, heard and drawn.
      const flashes = []; let shown = 0; let drawn = true; let back = 0; let was = uFront.value;
      const show = run.show.bind(run);
      run.show = (...a) => { show(...a); shown++; drawn &&= run.seen.at(-1).view.visible && run.seen.at(-1).view.front === 0; };
      for (let i = 0; i < 1200; i++) {
        run.step(0.05);
        if (i % 3 === 0) run.show([0, 1, 2][i % 9 / 3], i % 2 === 0);
        if (uFront.value === 0) flashes.push(i * 0.05); else if (uFront.value < was) back++; // the light never goes back but for a flash
        was = uFront.value;
      }
      out.gap = Math.min(...flashes.slice(1).map((t, i) => t - flashes[i]));
      Object.assign(out, { n: flashes.length, back, drawn, heard: thuds === shown });
      // One alone flashes, and its light goes out with it, also when the run is stopped.
      delete run.show;
      for (let i = 0; i < 60; i++) { run.playing = false; run.step(0.05); }
      run.show(0, true); out.alone = uFront.value === 0;
      run.step(0.05); run.step(0.05); out.same = uFront.value === run.seen.at(-1).view.front;
      for (let i = 0; i < 40; i++) run.step(0.05); out.dark = uFront.value === 1e9;
      run.end();
      // A key that is held down is one press.
      const { eventIndex } = app;
      for (const repeat of [false, true, true]) dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', repeat }));
      out.key = app.eventIndex - eventIndex;
      return out;
    });
    check(r.gap >= 0.349 && r.n > 100 && !r.back && r.drawn && r.heard, `while it runs: ${JSON.stringify(r)}`);
    check(r.alone && r.same && r.dark && r.key === 1, `one alone: ${JSON.stringify(r)}`);
    clean(page);
    return `${r.n} flashes for 400 collisions in a minute`;
  },

  async 'in a headset the histogram floats beside the detector, and a hand can move it'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      t.slowClock();
      const press = async (id) => { t.aim('right', id); await t.frames(); await t.tap('right', 'trigger'); };
      await press('physics');
      const { chart } = app.run;
      const out = { on: app.run.on, auto: chart.visible };
      await press('chart'); out.hidden = !chart.visible;
      await press('chart');
      await t.frames(5);
      out.shown = chart.visible;
      const inv = app.rig.matrixWorld.clone().invert();
      const at = () => chart.position.toArray();
      out.far = chart.position.distanceTo(app.panel.position);
      const bar = chart.bar.position.clone().applyMatrix4(chart.matrixWorld).applyMatrix4(inv);
      const R = xrd.controllers.right;
      const from = { x: 0.2, y: 1.2, z: -0.1 };
      const menu = app.panel.position.toArray().join();
      t.point(R, from, bar); await t.frames();
      out.near = chart.bar.scale.x > 1 && app.panel.bar.scale.x === 1;
      const a = at();
      R.updateButtonValue('trigger', 1); await t.frames();
      const b = at();
      t.point(R, from, { x: bar.x - 0.4, y: bar.y + 0.2, z: bar.z }); await t.frames();
      const c = at();
      R.updateButtonValue('trigger', 0); await t.frames();
      const gap = (p, q) => Math.hypot(...p.map((x, i) => x - q[i]));
      out.moved = [gap(a, b), gap(b, c)];
      out.still = menu === app.panel.position.toArray().join();
      app.run.show(8, true); await t.frames();
      app.togglePanel(true); app.placePanel();
      await press('over');
      out.over = [app.run.on, chart.visible].join();
      return out;
    });
    check(r.on && r.auto && r.hidden && r.shown && r.near && r.still && r.over === 'false,false', JSON.stringify(r));
    check(r.far > 0.4 && r.moved[0] < 0.01 && r.moved[1] > 0.2, `where it is: ${JSON.stringify(r)}`);
    clean(page);
  },

  async 'the tour takes the detector apart, and leaves everything as it was'() {
    const page = await open();
    const state = () => ({ cut: app.cut, ev: app.showEvent, event: app.eventIndex, vis: app.events[app.eventIndex].view.visible, labels: app.labels.visible, lat: app.lattice.there.value,
      shown: [...app.detector.uniforms.uShow.value].join(), apart: [...app.detector.uniforms.uApart.value].join(), lit: [...app.detector.uniforms.uLit.value].join(), floor: app.studio.floor.position.y });
    await page.evaluate(() => { app.setCut(45); app.toggleGroup(8); app.stepEvent(3); });
    const before = await page.evaluate(state);
    await page.click('#explore');
    const seen = await page.evaluate(() => {
      const { tour } = app;
      const ids = app.groups.map((g) => g.id);
      const u = app.detector.uniforms;
      const out = [];
      const n = document.getElementById('t-line').children.length;
      for (let i = 0; i < n; i++) {
        if (tour.i !== i) return `stop ${i} did not follow by itself`;
        tour.t = tour.stop.time / 2; tour.pose(0);
        out.push({ head: document.getElementById('t-head').textContent, shown: ids.filter((_, k) => u.uShow.value[k]), apart: ids.filter((_, k) => u.uApart.value[k] && u.uShow.value[k]), next: !document.getElementById('t-next').disabled, event: app.events[app.eventIndex].view.visible, lit: [...u.uLit.value],
          fits: ['t-head', 't-text', 't-end', 't-next'].every((id) => { const b = document.getElementById(id).getBoundingClientRect(); return b.width > 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight; }) });
        tour.t = tour.stop.time - 0.001; tour.step(0.002);
      }
      return { out, over: !tour.on };
    });
    check(seen.out, seen);
    check(seen.over && new Set(seen.out.map((s) => s.head)).size === seen.out.length, 'the tour did not finish, or repeats itself');
    check(seen.out.every((s, i) => s.next === i < seen.out.length - 1), 'Next should work on every stop but the last, which End tour leaves');
    check(seen.out.every((s) => s.fits), `words off the screen: ${seen.out.filter((s) => !s.fits).map((s) => s.head)}`);
    check(seen.out[1].shown.join() === 'beampipe,vertex' && seen.out[1].apart.join() === 'beampipe,vertex', JSON.stringify(seen.out[1]));
    check(seen.out[6].shown.length === 7 && seen.out[6].apart.join() === 'hcal', JSON.stringify(seen.out[6]));
    check(seen.out[9].apart.join() === 'nozzle,ecal,hcal,yoke', JSON.stringify(seen.out[9]));
    const [, , , , , , , , nozzles] = seen.out; // on their own: lit, over a dim detector
    check(nozzles.apart.join() === 'nozzle' && nozzles.lit[1] > 1.5 && nozzles.lit.every((v, k) => k === 1 || v < 0.2), JSON.stringify(nozzles));
    check(seen.out[10].event && seen.out[10].shown.length === 9 && !seen.out[10].apart.length && !seen.out[5].event, JSON.stringify(seen.out[10]));
    const after = await page.evaluate(state);
    check(JSON.stringify(after) === JSON.stringify(before), `left behind: ${JSON.stringify([before, after])}`);
    // Taking the camera, or pressing Space, pauses it; Escape ends it.
    await page.click('#explore');
    await page.mouse.move(500, 120); await page.mouse.down(); await page.mouse.move(540, 130); await page.mouse.up();
    check(await page.evaluate(() => app.tour.on && !app.tour.playing), 'dragging did not pause the tour');
    await page.keyboard.press('Escape');
    check(await page.evaluate(() => !app.tour.on && document.getElementById('explore').getBoundingClientRect().width > 0), 'Escape did not end the tour');
    clean(page);
  },

  // Three, as it draws much: they can run on different machines.
  'labels are whole from every side, or absent, cut open by 45°': () => labelsWhole(45, 5),
  'labels are whole from every side, or absent, cut open by 105°': () => labelsWhole(105, 12),
  'labels are whole from every side, or absent, cut open by 180°': () => labelsWhole(180, 15),

  async 'the tour in a headset moves the detector and never the user'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      const press = async (id) => {
        t.aim('right', id); await t.frames();
        if (app.panel.hover?.id !== id) throw new Error(`pointing at ${id} found ${app.panel.hover?.id}`);
        await t.tap('right', 'trigger');
      };
      await press('tour');
      const eye = t.eye();
      const out = [];
      const low = [eye.y - t.world().y];
      for (let i = 0; i < 9; i++) {
        await press('on');
        const now = t.eye(); const w = t.world();
        out.push({ i: app.tour.i, moved: Math.hypot(now.x - eye.x, now.y - eye.y, now.z - eye.z), size: Math.max(...app.tour.stop.size) * w.s, away: Math.hypot(eye.x - w.x, eye.z - w.z) });
      }
      await press('play');
      const paused = !app.tour.playing;
      await press('back'); await press('on'); await press('on'); await press('on'); // the last one, with a collision, at full size
      app.stepEvent(1); // nothing comes after it
      const last = { i: app.tour.i, s: t.world().s, event: app.events[app.eventIndex].view.visible };
      await press('end');
      // For someone who sits, too; and it stays there when they lean.
      xrd.position.set(0, 1.15, 0); await t.frames();
      app.tour.start(); await t.frames();
      low.push(t.eye().y - t.world().y);
      const { y } = t.world();
      xrd.position.set(0, 0.95, 0); await t.frames();
      app.tour.go(1); await t.frames();
      low.push(0.305 + t.world().y - y);
      app.tour.end(); await t.frames();
      return { low, out, paused, last, on: app.tour.on, s: t.world().s, whole: app.panel.targets.length > 20 };
    });
    r.out.forEach((o, k) => {
      check(o.i === k + 1 && o.moved < 0.02, `stop ${k + 1}: ${JSON.stringify(o)}`);
      near(o.size, 0.85, 0.01, 'half width of the model');
      check(o.away - o.size > 1, `too close: ${JSON.stringify(o)}`);
    });
    check(r.low.every((d) => Math.abs(d - 0.305) < 0.01), `below the eyes: ${r.low}`);
    check(r.paused && r.last.i === 11 && r.last.event && !r.on && r.whole, JSON.stringify(r));
    near(r.last.s, 1, 1e-3, 'scale at the last stop');
    near(r.s, 1, 1e-3, 'scale afterwards');
    clean(page);
  },

  async 'in VR the sticks walk, rise and look around, as in a first-person game'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      xrd.position.set(0.8, 1.6, 0.6); await t.frames(); // away from the middle of the room
      const L = xrd.controllers.left; const R = xrd.controllers.right;
      const rest = async () => { do await t.frames(); while (app.spinning); };
      const push = async (c, x, y, n) => { c.updateAxes('thumbstick', x, y); await t.frames(n); c.updateAxes('thumbstick', 0, 0); await rest(); };
      const still = () => [...app.world.matrix.elements, ...app.inside.quanta.matrix.elements].join();
      const { spin } = app;
      let asked = 0;
      app.spin = function (p, dt) { spin.call(this, p, dt); asked += 1.9 * p * dt; };
      const heard = []; const { foley } = app.music;
      app.music.foley = { move: (lens, servo) => heard.push(servo), hum() {}, thud() {}, out: { gain: { setTargetAtTime() {} } } };
      const look = async (x) => { // how far it turned to the right, of what was asked, how far the head moved, and whether anything else did
        asked = 0;
        const a = t.eye(); const w = still(); await push(R, x, 0.2, 8); const b = t.eye();
        return [Math.atan2(a.fx * b.fz - a.fz * b.fx, a.fx * b.fx + a.fz * b.fz), asked, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), w === still()];
      };
      const out = { looks: [await look(1), await look(-0.6)] };
      // A controller with a trackpad and no stick has only two axes.
      const p = app.rig.position.clone(); app.input.pad(app.input.hands[0], { gamepad: { axes: [0, -1], buttons: [] }, handedness: 'left' }, 0.1);
      out.pad = p.distanceTo(app.rig.position);
      app.place('table'); await t.frames();
      out.looks.push(await look(1));
      app.place('life'); await t.frames();
      await look(1); // then forwards is where one looks now
      const e = t.eye(); await push(L, 0, -1, 6); const c = t.eye(); await push(R, 0, -1, 6);
      out.walk = { b: e, c, d: t.eye() };
      app.inside.immerse.toggle(true); await t.frames();
      while (app.inside.immerse.going) await t.frames();
      out.looks.push(await look(1));
      out.heard = Math.max(...heard);
      app.music.foley = foley;
      return out;
    });
    r.looks.forEach(([d, asked, moved, rest], i) => check(Math.sign(d) === (i === 1 ? -1 : 1) && d / asked > 0.9 && d / asked < 1.01 && moved < 0.001 && rest, `look ${i}: ${[d, asked, moved, rest]}`));
    check(r.heard === 0, 'the servo is heard, and nothing turns');
    check(r.pad > 0.1, 'a trackpad does not walk');
    const { b, c, d } = r.walk;
    const way = [c.x - b.x, c.z - b.z];
    check((way[0] * b.fx + way[1] * b.fz) / Math.hypot(...way) > 0.99, 'did not walk forwards');
    check(d.y > c.y + 0.02, 'did not rise');
    clean(page);
  },

  async 'the menu and the histogram are never inside of the detector or behind it'() {
    const out = [];
    for (const mode of ['vr', 'ar']) {
      const page = await open({ query: '?nolens' });
      await enter(page, mode);
      const r = await page.evaluate(async (mode) => {
        const { panel, run: { chart } } = app; const both = [panel, chart]; const out = { bad: [], usual: 0, near: 9, ms: 0, n: 0, hidden: 0 };
        await t.frames(4);
        app.run.start(); await t.frames(2); app.togglePanel(true); app.toggleChart(true);
        const eye = () => app.head.clone().applyMatrix4(app.rig.matrixWorld);
        const g = app.detector.geometry; const { aPlace, aPart } = g.attributes; const { extent, sectors } = app.detector.info;
        const at = (i) => [0, 1, 2].map((c) => (aPlace.array[i * 4 + c] / 32767) * extent);
        const wall = (cut) => { // the triangles that are there
          const n = (cut / 360) * sectors; const kept = (k) => k >= n; const list = [];
          for (let k = 0; k < g.index.count; k += 3) {
            const ids = [0, 1, 2].map((c) => g.index.array[k + c]);
            const [part, sector, next] = [0, 1, 2].map((c) => aPart.data.array[ids[0] * aPart.data.stride + aPart.offset + c]);
            if (app.groups[part].id !== 'nozzle' && (!kept(sector & 31) || (next !== 255 && kept(next)))) continue;
            const [a, b, c] = ids.map(at); list.push(...a, b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]);
          }
          return new Float32Array(list);
        };
        const hits = (T, a, b) => {
          const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z];
          for (let i = 0; i < T.length; i += 9) {
            const px = dy * T[i + 8] - dz * T[i + 7]; const py = dz * T[i + 6] - dx * T[i + 8]; const pz = dx * T[i + 7] - dy * T[i + 6];
            const det = T[i + 3] * px + T[i + 4] * py + T[i + 5] * pz; if (Math.abs(det) < 1e-12) continue;
            const sx = a.x - T[i]; const sy = a.y - T[i + 1]; const sz = a.z - T[i + 2];
            const u = (sx * px + sy * py + sz * pz) / det; if (u < 0 || u > 1) continue;
            const qx = sy * T[i + 5] - sz * T[i + 4]; const qy = sz * T[i + 3] - sx * T[i + 5]; const qz = sx * T[i + 4] - sy * T[i + 3];
            const v = (dx * qx + dy * qy + dz * qz) / det; if (v < 0 || u + v > 1) continue;
            const w = (T[i + 6] * qx + T[i + 7] * qy + T[i + 8] * qz) / det; if (w >= 0 && w <= 1) return true;
          }
          return false;
        };
        const back = app.world.matrix.clone();
        const look = (T, name, count = true) => { // from the eye to points all over them
          back.copy(app.world.matrix).invert();
          const from = eye().applyMatrix4(back); let n = 0;
          for (const p of both) {
            const [x0, x1, y0, y1] = p.extent; let here = 0;
            for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) here += hits(T, from, p.localToWorld(eye().set(x0 + ((x1 - x0) * i) / 3, y0 + ((y1 - y0) * j) / 3, 0)).applyMatrix4(back));
            n += here;
            if (here && count) out.bad.push(`${name} ${p === panel ? 'menu' : 'histogram'} ${here}`);
            out.near = Math.min(out.near, p.position.distanceTo(eye()));
          }
          return n;
        };
        const bare = (f) => { const { clear } = app; app.clear = { place() {}, put() {}, step() {} }; f(); app.clear = clear; return both.map((p) => p.position.toArray().join()).join(); };
        const set = () => { app.placePanel(); app.placeChart(); };
        // Where nothing is in the way, they are where they always were.
        for (const name of mode === 'ar' ? ['table'] : ['life', 'table']) {
          app.place(name); await t.frames(20);
          const now = both.map((p) => p.position.toArray().join()).join();
          if (now === bare(set)) out.usual++; else out.bad.push(`${name}: not in the usual place`);
        }
        let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        for (const name of mode === 'ar' ? ['table'] : ['life', 'table']) for (const cut of [90, 180, 0]) {
          app.place(name); app.setCut(cut); const T = wall(cut); app.solid.ready();
          const big = name === 'life' ? 1 : 0.1;
          for (let k = 0; k < 8;) {
            const e = eye(); const a = rnd() * 7; const far = big === 1 ? rnd() * 8 : 0.3 + rnd();
            app.rig.position.x += far * Math.cos(a) - e.x; app.rig.position.z += far * Math.sin(a) - e.z; app.rig.rotation.y = rnd() * 7; app.rig.updateMatrixWorld();
            if (app.solid.far(eye()) < (big === 1 ? 0.25 : 0.1)) continue; // nobody stands there
            k++;
            bare(set); const was = look(T, '', false); out.hidden += was > 0; const t0 = performance.now(); set(); out.ms += performance.now() - t0; out.n++;
            look(T, `${name} ${cut} at ${eye().toArray().map((x) => x.toFixed(2))}`);
          }
        }
        // The detector closes around them, and they come out by themselves, and so they do after a hand let go of one in it.
        const T = wall(0); const life = mode === 'vr';
        app.place(life ? 'life' : 'table'); app.setCut(90); await t.frames(3);
        if (life) { const e = eye(); app.rig.position.x += 5.2 - e.x; app.rig.position.z += 1 - e.z; app.rig.updateMatrixWorld(); app.setCut(180); set(); app.setCut(0); const f = eye(); app.rig.position.x += 7 - f.x; app.rig.updateMatrixWorld(); } else { app.setCut(0); for (const p of both) { p.position.setFromMatrixPosition(app.world.matrix); p.updateMatrixWorld(); } }
        out.closed = look(T, '', false);
        for (let i = 0; i < 120; i++) { app.clear.step(1 / 60); }
        look(T, 'closed');
        const t1 = performance.now(); for (let i = 0; i < 200; i++) app.clear.step(1 / 60); out.each = (performance.now() - t1) / 200;
        out.still = (() => { const a = both.map((p) => p.position.toArray().join()).join(); for (let i = 0; i < 100; i++) app.clear.step(1 / 60); return a === both.map((p) => p.position.toArray().join()).join(); })();
        out.ms /= out.n;
        return out;
      }, mode);
      check(!r.bad.length && r.still && r.hidden > 3 && r.closed > 0 && r.near > 0.29, `${mode}: ${JSON.stringify(r)}`);
      out.push(`${mode}: ${r.hidden} of ${r.n} were hidden, ${r.ms.toFixed(1)} ms to place, ${r.each.toFixed(2)} ms a frame`);
      clean(page);
    }
    return out.join('; ');
  },

  async 'the stick does not walk through the detector or the magnets, and nothing else is held back'() {
    const page = await open({ query: '?nolens' });
    await enter(page);
    const r = await page.evaluate(async () => {
      const out = {};
      const eye = () => app.head.clone().applyMatrix4(app.rig.matrixWorld);
      const put = (x, z, y = 0) => { const e = eye(); app.rig.position.x += x - e.x; app.rig.position.z += z - e.z; app.rig.position.y = y; app.rig.updateMatrixWorld(); };
      const go = (x, z, s) => { // towards (x, z) for s seconds
        const yaw = app.rig.rotation.y + app.headYaw();
        for (let i = 0; i < s * 60; i++) { const l = Math.hypot(x, z); app.walk((x * Math.cos(yaw) - z * Math.sin(yaw)) / l, (x * Math.sin(yaw) + z * Math.cos(yaw)) / l, 1 / 60); }
        const e = eye(); return [e.x, e.y, e.z];
      };
      await t.frames(4);
      app.togglePanel(false);
      // Every corner of the mesh is part of something solid.
      const g = app.detector.geometry;
      const { aPlace, aPart } = g.attributes; const { extent, sectors } = app.detector.info;
      const at = (i) => [0, 1, 2].map((c) => (aPlace.array[i * 4 + c] / 32767) * extent);
      app.setCut(0); app.solid.ready();
      out.off = 0;
      for (let i = 0; i < aPlace.count; i += 7) out.off = Math.max(out.off, app.solid.detector(...at(i)));
      // The triangles that are there, with this cut. Does the head pass through one, on its way from a to b?
      const wall = (cut) => {
        app.setCut(cut); app.solid.ready();
        const n = (cut / 360) * sectors; const kept = (k) => k >= n; const list = [];
        for (let k = 0; k < g.index.count; k += 3) {
          const ids = [0, 1, 2].map((c) => g.index.array[k + c]);
          const [part, sector, next] = [0, 1, 2].map((c) => aPart.data.array[ids[0] * aPart.data.stride + aPart.offset + c]);
          if (app.groups[part].id !== 'nozzle' && (!kept(sector & 31) || (next !== 255 && kept(next)))) continue;
          const [a, b, c] = ids.map(at); list.push(...a, b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]);
        }
        return new Float32Array(list);
      };
      const hits = (T, a, b) => {
        const [dx, dy, dz] = [b.x - a.x, b.y - a.y, b.z - a.z]; let n = 0;
        for (let i = 0; i < T.length; i += 9) {
          const px = dy * T[i + 8] - dz * T[i + 7]; const py = dz * T[i + 6] - dx * T[i + 8]; const pz = dx * T[i + 7] - dy * T[i + 6];
          const det = T[i + 3] * px + T[i + 4] * py + T[i + 5] * pz; if (Math.abs(det) < 1e-12) continue;
          const sx = a.x - T[i]; const sy = a.y - T[i + 1]; const sz = a.z - T[i + 2];
          const u = (sx * px + sy * py + sz * pz) / det; if (u < 0 || u > 1) continue;
          const qx = sy * T[i + 5] - sz * T[i + 4]; const qy = sz * T[i + 3] - sx * T[i + 5]; const qz = sx * T[i + 4] - sy * T[i + 3];
          const v = (dx * qx + dy * qy + dz * qz) / det; if (v < 0 || u + v > 1) continue;
          const w = (T[i + 6] * qx + T[i + 7] * qy + T[i + 8] * qz) / det; if (w >= 0 && w <= 1) n++;
        }
        return n;
      };
      let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      Object.assign(out, { through: 0, least: 9, met: 0, steps: 0 });
      for (const cut of [90, 180, 45]) {
        const T = wall(cut);
        out.wall = Math.max(out.wall ?? 0, hits(T, { x: 9, y: 1.6, z: 0.4 }, { x: -9, y: 1.7, z: 0.5 }));
        for (let k = 0; k < 6; k++) {
          put(7.5, (rnd() - 0.5) * 10, rnd() * 1.5);
          for (let leg = 0; leg < 5; leg++) {
            const a = eye(); // mostly to the middle
            const way = leg % 2 ? rnd() * 7 : Math.atan2(-a.z + (rnd() - 0.5) * 6, -a.x);
            let from = a;
            for (let i = 0; i < 8; i++) {
              go(Math.cos(way), Math.sin(way), 0.2);
              const b = eye(); out.steps++;
              if (Math.hypot(b.x - from.x, b.z - from.z) < 0.4) out.met++;
              out.through += hits(T, from, b); out.least = Math.min(out.least, app.solid.far(b)); from = b;
            }
          }
        }
      }
      // Into the open part up to the far wall, and along it.
      app.setCut(90); put(9, 1); out.in = go(-1, 0, 6); out.along = go(-1, 1, 1);
      // Over a magnet, which is lower than a step.
      put(3, 8); out.over = go(-1, 0, 3);
      // Lower than that one runs into it.
      put(3, 8, 0.25 - eye().y + app.rig.position.y + 0.1); out.low = go(-1, 0, 3);
      // Up and down as one likes, and through what is not shown.
      put(9, 4); app.rise(-1, 1); out.down = app.rig.position.y; app.rise(1, 1);
      const see = app.showDetector; app.showDetector = false; app.groups.forEach((_, i) => app.detector.setVisible(i, false));
      put(9, 1); out.empty = go(-1, 0, 6); app.showDetector = see; app.groups.forEach((_, i) => app.detector.setVisible(i, app.sees(i)));
      // Whoever it is closed around walks out.
      put(3, 1); app.setCut(0); out.closed = go(1, 0, 3); app.setCut(90);
      // A step of one's own, or a head in the wall, at life size and over the model: nothing moves.
      const x = xrd.position.x; const z = xrd.position.z;
      const move = async (dx) => { const yaw = app.rig.rotation.y; for (let i = 1; i <= 10; i++) { xrd.position.set(x + (dx * i * Math.cos(yaw)) / 10, xrd.position.y, z + (dx * i * Math.sin(yaw)) / 10); await t.frames(); } await t.frames(); return eye().x; };
      const all = () => [...app.rig.matrixWorld.elements, ...app.world.matrix.elements].join();
      out.stay = [];
      for (const name of ['life', 'table']) {
        app.place(name); await t.frames(2); if (name === 'life') put(0.5, 1); await t.frames(3);
        const was = all(); const from = eye().x;
        out.stay.push([was === (await move(name === 'life' ? -0.6 : -1.4), all()), from - eye().x]);
        if (name === 'life') { // from there the stick takes them out, and no further in
          const a = eye().x; out.inside = app.solid.far(eye()); out.deeper = a - go(-1, 0, 1)[0]; out.out = go(1, 0, 1)[0];
        }
        xrd.position.set(x, xrd.position.y, z); await t.frames(3);
      }
      // With the stick one does not walk through that either.
      xrd.position.set(x, xrd.position.y, z); await t.frames(3); app.place('table'); put(1.5, 0.02); out.model = go(-1, 0, 2);
      const t0 = performance.now(); app.place('life'); put(0.3, 1); go(-1, 0.2, 5); out.ms = (performance.now() - t0) / 300;
      return out;
    });
    check(r.off < 0.03, `the mesh is ${r.off} m outside of what is solid`);
    check(r.wall > 2 && r.met > 20 && r.through === 0 && r.least > 0.2, `through ${r.through} walls: ${JSON.stringify(r)}`);
    check(r.in[0] > 0.2 && r.in[0] < 0.3 && r.along[2] - r.in[2] > 1, `in the open part: ${JSON.stringify(r)}`);
    check(r.over[0] < -2 && r.low[0] > 0.5 && r.down < -0.5, `over and under: ${JSON.stringify(r)}`);
    check(r.empty[0] < -2 && r.closed[0] > 8, `free to go: ${JSON.stringify(r)}`);
    check(r.stay.every(([same, far]) => same && far > 0.5) && r.inside < 0 && Math.abs(r.deeper) < 1e-6 && r.out > 0.2, `leaning: ${JSON.stringify(r)}`);
    check(r.model[0] > 0.2, `through the model: ${JSON.stringify(r)}`);
    clean(page);
  },

  async 'with one controller, pressing its stick changes between walking and looking around'() {
    const page = await open();
    await enter(page);
    await page.waitForFunction(() => app.input.hands.every((h) => h.real.model));
    const r = await page.evaluate(async () => {
      const { left, right } = xrd.controllers;
      const out = {};
      const words = (i) => { app.input.hands[i].tips.draw(app.input.hands[i].real, app); return app.input.hands[i].tips.words[2]; };
      const does = async (c) => {
        const [p, yaw] = [app.rig.position.clone(), app.rig.rotation.y];
        c.updateAxes('thumbstick', c === left ? 0 : 1, c === left ? 1 : 0); await t.frames(8);
        c.updateAxes('thumbstick', 0, 0); await t.frames(20);
        const e = Math.abs(app.rig.rotation.y - yaw) > 0.01;
        return e ? 'looks' : app.rig.position.distanceTo(p) > 0.01 ? 'walks' : '';
      };
      const press = async (c) => { c.updateButtonValue('thumbstick', 1); await t.frames(); c.updateButtonValue('thumbstick', 0); await t.frames(); };
      // With both it does nothing, and nothing is said of it.
      await press(right); out.both = [await does(right), words(0), words(1)].join('|');
      left.connected = false; await t.frames(4);
      out.alone = [await does(right), words(1)].join('|');
      await press(right); out.pressed = [await does(right), words(1)].join('|');
      await press(right); out.back = [await does(right), words(1)].join('|');
      await press(right);
      left.connected = true; await t.frames(4);
      out.two = [await does(right), words(1)].join('|');
      return out;
    });
    check(r.both === 'looks|Walk|Look around · rise' && r.alone === 'looks|Look around · press to walk' && r.pressed === 'walks|Walk · press to look around' && r.back === r.alone && r.two === 'looks|Look around · rise', JSON.stringify(r));
    clean(page);
  },

  async 'over passthrough the right stick turns the detector about its middle'() {
    const page = await open();
    await enter(page, 'ar');
    const r = await page.evaluate(async () => {
      xrd.position.set(0.8, 1.6, 0.6); await t.frames();
      const R = xrd.controllers.right;
      const turned = () => { const e = app.world.matrix.elements; return Math.atan2(e[8], e[10]); };
      const hold = async (x, y, n) => { R.updateAxes('thumbstick', x, y); await t.frames(n); R.updateAxes('thumbstick', 0, 0); do await t.frames(); while (app.spinning); };
      const a = t.eye(); const w = t.world();
      const steps = [];
      const { spin } = app;
      let asked = 0; // what the stick asks for, rad
      app.spin = function (push, dt) { const from = turned(); spin.call(this, push, dt); const d = turned() - from; if (d) steps.push(d / dt); asked += 1.3 * push * dt; };
      await hold(1, 0.4, 8);
      const want = asked;
      const right = turned(); const b = t.eye(); const v = t.world();
      await hold(-0.6, 0, 6);
      const left = turned() - right;
      const still = turned(); await t.frames(5);
      const out = { right, want, left, ask: asked - want, rest: turned() - still, most: Math.max(...steps.map(Math.abs)), moved: Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), middle: Math.hypot(w.x - v.x, w.y - v.y, w.z - v.z), size: v.s };
      // It is heard while it turns, faster for a stronger push, and not otherwise.
      let heard = [];
      const { foley } = app.music;
      app.music.foley = { move: (lens, servo) => heard.push([lens, servo]), hum() {}, thud() {}, out: { gain: { setTargetAtTime() {} } } };
      const listen = async (x) => {
        heard = [];
        R.updateAxes('thumbstick', x, 0); await t.frames(20);
        const top = Math.max(...heard.map((h) => h[1])); const lens = Math.max(...heard.map((h) => h[0]));
        R.updateAxes('thumbstick', 0, 0); do await t.frames(); while (app.spinning);
        heard = []; await t.frames(4);
        return [top, lens, Math.max(...heard.map((h) => h[1]))];
      };
      out.heard = [await listen(1), await listen(-0.6), await listen(0)];
      app.music.foley = foley;
      // The same push for the same time turns it as far at any frame rate, even or not.
      const far = (frames) => {
        const from = turned();
        for (const dt of frames) spin.call(app, 0.5, dt);
        do spin.call(app, 0, frames.at(-1)); while (app.spinning);
        return turned() - from;
      };
      out.far = [Array(30).fill(0.01), [0.05, 0.01, 0.05, 0.04, 0.05, 0.02, 0.05, 0.03], [0.004, 0.05, 0.05, 0.05, 0.05, 0.05, 0.046]].map(far);
      app.place('table'); await t.frames();
      out.again = turned();
      // The diagram of the collision turns, too, and the detector stays as it was.
      app.inside.immerse.toggle(true); await t.frames();
      const q = () => { const m = app.inside.quanta.matrix.elements; return [Math.atan2(m[8], m[10]), m[12], m[13], m[14]]; };
      const from = q(); await hold(1, 0, 6); const to = q();
      out.micro = [Math.sin(to[0] - from[0]), Math.hypot(...[1, 2, 3].map((k) => to[k] - from[k])), turned()];
      return out;
    });
    check(r.want > 0 && r.ask < 0 && r.right / r.want > 0.9 && r.right / r.want < 1.01 && r.left / r.ask > 0.9 && r.left / r.ask < 1.01, `right ${r.right} of ${r.want}, left ${r.left} of ${r.ask}`); // the near side follows the stick
    check(r.rest === 0 && r.most <= 1.301, `at rest ${r.rest}, up to ${r.most} rad/s`);
    const [full, some, none] = r.heard;
    check(full[0] > 0.5 && some[0] > 0.05 && some[0] < full[0] && none[0] === 0 && [full, some, none].every((h) => h[1] === 0 && h[2] === 0), `heard: ${JSON.stringify(r.heard)}`);
    r.far.forEach((d) => near(d, 1.3 * 0.5 * 0.3, 0.002, 'turned in 0.3 s'));
    check(r.moved < 0.001 && r.middle < 1e-6 && Math.abs(r.size - 0.1) < 1e-6, `the user moved ${r.moved}, the middle ${r.middle}, size ${r.size}`);
    check(r.again === 0, `Recenter leaves it turned: ${r.again}`);
    check(r.micro[0] > 0.01 && r.micro[1] < 1e-6 && r.micro[2] === 0, `diagram: ${r.micro}`);
    clean(page);
  },

  async 'grab moves, two hands scale, letting go never jumps'() {
    const page = await open();
    await enter(page, 'ar');
    const r = await page.evaluate(async () => {
      app.place('table'); await t.frames();
      const L = xrd.controllers.left; const R = xrd.controllers.right;
      L.position.set(-0.2, 1.1, -0.4); R.position.set(0.2, 1.1, -0.4); await t.frames();
      const w0 = t.world();
      R.updateButtonValue('squeeze', 1); await t.frames();
      const w1 = t.world();
      R.position.set(0.2, 1.4, -0.4); await t.frames();
      const w2 = t.world();
      L.updateButtonValue('squeeze', 1); await t.frames();
      const w3 = t.world();
      L.position.set(-0.4, 1.4, -0.4); L.position.set(-0.4, 1.1, -0.4); R.position.set(0.4, 1.4, -0.4); await t.frames();
      const w4 = t.world();
      L.connected = false; await t.frames(); // controller lost mid-grab
      const w5 = t.world();
      L.connected = true; L.updateButtonValue('squeeze', 0); R.updateButtonValue('squeeze', 0); await t.frames();
      return [w0, w1, w2, w3, w4, w5, t.world()];
    });
    const jump = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) + Math.abs(a.s - b.s);
    near(jump(r[0], r[1]), 0, 1e-3, 'jump on grab');
    near(r[2].y - r[1].y, 0.3, 0.01, 'followed the hand');
    near(jump(r[2], r[3]), 0, 1e-3, 'jump on second hand');
    near(r[4].s / r[3].s, Math.hypot(0.8, 0.3) / Math.hypot(0.4, 0.3), 0.05, 'two-hand scale');
    near(jump(r[4], r[5]), 0, 1e-3, 'jump when a controller drops out');
    near(jump(r[5], r[6]), 0, 1e-3, 'jump on release');
    clean(page);
  },

  async 'what a hand holds does not jump when the scene changes'() {
    const page = await open();
    await enter(page, 'ar');
    const r = await page.evaluate(async () => {
      t.slowClock();
      const { left, right } = xrd.controllers;
      const { quanta, immerse } = app.inside;
      const of = (m) => { const e = m.elements; return [e[12], e[13], e[14], Math.hypot(e[0], e[1], e[2])]; };
      const gap = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
      const out = {}; const start = of(app.world.matrix);
      t.point(right, { x: 0.3, y: 1.2, z: -0.3 }, { x: 0.3, y: 1.2, z: -9 }); await t.frames();
      right.updateButtonValue('squeeze', 1); await t.frames();
      const hall = of(app.world.matrix);
      // Into the collision, the grip held: the diagram is in front, and then follows the hand.
      await t.tap('left', 'x-button');
      const there = of(quanta.matrix);
      immerse.place(); out.into = gap(there, of(quanta.matrix)); await t.frames();
      const a = of(quanta.matrix);
      right.position.set(0.3, 1.5, -0.3); await t.frames();
      out.lift = of(quanta.matrix)[1] - a[1];
      // A walk there, and back: the detector is where it was, and then follows, too.
      left.updateAxes('thumbstick', 0, -1); await t.frames(6); left.updateAxes('thumbstick', 0, 0); await t.frames();
      await t.tap('left', 'x-button');
      out.back = gap(hall, of(app.world.matrix));
      right.position.set(0.3, 1.3, -0.3); await t.frames();
      out.lower = of(app.world.matrix)[1] - hall[1];
      // The same with the hand that presses X.
      right.updateButtonValue('squeeze', 0); await t.frames(); const low = of(app.world.matrix);
      left.updateButtonValue('squeeze', 1); await t.frames();
      await t.tap('left', 'x-button');
      left.updateAxes('thumbstick', 0, -1); await t.frames(6); left.updateAxes('thumbstick', 0, 0); await t.frames();
      await t.tap('left', 'x-button'); await t.frames();
      out.own = gap(low, of(app.world.matrix));
      left.updateButtonValue('squeeze', 0); await t.frames();
      right.updateButtonValue('squeeze', 1); await t.frames();
      // Recenter, with the other hand.
      t.aim('left', 'home'); await t.frames(); await t.tap('left', 'trigger');
      out.table = gap(start, of(app.world.matrix)); const set = of(app.world.matrix);
      right.position.set(0.3, 1.5, -0.3); await t.frames();
      const then = of(app.world.matrix); out.table2 = [then[1] - set[1], then[3]];
      right.updateButtonValue('squeeze', 0); await t.frames();
      // And the tour, which sets the user down beside a model.
      right.updateButtonValue('squeeze', 1); await t.frames();
      app.tour.start(); await t.frames();
      const w = app.tour.world;
      out.tour = gap(of(app.world.matrix), [...w.p[1].toArray(), w.s[1].x]);
      return out;
    });
    check(r.into < 1e-3 && r.back < 1e-3 && r.own < 1e-3 && r.tour < 1e-3, `it jumped: ${JSON.stringify(r)}`);
    near(r.lift, 0.3, 0.01, 'the diagram with the hand'); near(r.lower, -0.2, 0.01, 'the detector with the hand');
    near(r.table, 0, 1e-3, 'Recenter'); near(r.table2[0], 0.2, 0.01, 'the model with the hand'); near(r.table2[1], 0.1, 1e-3, 'its size');
    clean(page);
  },

  async 'a held trigger drags; it neither jumps nor opens the panel'() {
    const page = await open();
    await enter(page, 'ar');
    const r = await page.evaluate(async () => {
      app.togglePanel(false);
      const R = xrd.controllers.right;
      R.position.set(0.2, 1.1, -0.4); await t.frames();
      const w0 = t.world();
      R.updateButtonValue('trigger', 1); await t.frames();
      await new Promise((r) => setTimeout(r, 400)); await t.frames();
      const w1 = t.world();
      R.position.set(0.2, 1.3, -0.4); await t.frames();
      const w2 = t.world();
      R.updateButtonValue('trigger', 0); await t.frames();
      return { w0, w1, w2, panel: app.panel.visible };
    });
    near(r.w1.y, r.w0.y, 1e-3, 'jump on hold');
    near(r.w2.y - r.w1.y, 0.2, 0.01, 'followed the hand');
    check(!r.panel, 'a drag opened the panel');
    clean(page);
  },

  async 'in VR no grip or trigger moves or resizes the detector'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      const L = xrd.controllers.left; const R = xrd.controllers.right; const all = () => app.world.matrix.elements.join();
      const out = {};
      app.togglePanel(false);
      for (const name of ['life', 'table']) {
        app.place(name); L.position.set(-0.2, 1.1, -0.4); R.position.set(0.2, 1.1, -0.4); await t.frames(3);
        const was = all();
        for (const b of ['squeeze', 'trigger']) {
          for (const c of [R, L]) { c.updateButtonValue(b, 1); await t.frames(); }
          for (const h of app.input.hands) if (h.select) h.select -= 1000;
          R.position.set(0.4, 1.4, -0.4); await t.frames(3); L.position.set(-0.5, 1.0, -0.3); await t.frames(3);
          for (const c of [R, L]) c.updateButtonValue(b, 0);
          await t.frames(2);
          out[`${name} ${b}`] = was === all() && app.input.grabbing === 0;
        }
      }
      // The sticks work with a grip held, and the menu still comes along with it.
      app.place('life'); R.updateButtonValue('squeeze', 1); await t.frames(); const yaw = app.rig.rotation.y;
      R.updateAxes('thumbstick', 1, 0); await t.frames(6); R.updateAxes('thumbstick', 0, 0); R.updateButtonValue('squeeze', 0); await t.frames(20);
      out.turned = Math.abs(app.rig.rotation.y - yaw) > 0.01;
      const { tips, real } = app.input.hands[1]; tips.find(real, false); tips.draw(real, app); out.words = tips.words.slice(0, 2).join();
      // Neither do bare hands, one or both.
      xrd.primaryInputMode = 'hand'; await t.frames(5);
      const { left, right } = xrd.hands; const was = all();
      left.position.set(-0.2, 1.1, -0.4); right.position.set(0.2, 1.1, -0.4); await t.frames(20);
      for (const h of [right, left]) {
        h.updatePinchValue(1); await t.frames(2); for (const o of app.input.hands) if (o.select) o.select -= 1000;
        h.position.set(h === right ? 0.3 : -0.6, 1.3, -0.4); await t.frames(20);
      }
      for (const h of [right, left]) { h.updatePinchValue(0); await t.frames(2); }
      out.bare = was === all();
      return out;
    });
    check(['life squeeze', 'life trigger', 'table squeeze', 'table trigger', 'turned'].every((k) => r[k]) && r.words === 'Press,Move the menu', JSON.stringify(r));
    check(r.bare, `bare hands: ${JSON.stringify(r)}`);
    clean(page);
  },

  async 'X goes into the collision and back, in the hall and in a real room'() {
    for (const id of ['vr', 'ar']) {
      const page = await open();
      await enter(page, id);
      const r = await page.evaluate(async () => {
        t.slowClock();
        const { inside, panel, rig, scene } = app;
        const { quanta } = inside;
        const out = {};
        const R = xrd.controllers.right;
        const eye = t.eye(); const world = t.world(); const { cut } = app;
        await t.tap('left', 'x-button'); await t.frames();
        out.there = inside.on && app.stage === inside.scene && rig.parent === inside.scene && panel.parent === inside.scene;
        out.dome = quanta.dome.visible;
        // The names stand in the room, in front of the eyes, near the diagram and readable.
        const names = () => {
          const { position, aShow } = quanta.names.geometry.attributes;
          const e = t.eye();
          return quanta.names.list.map((l, i) => {
            const c = [0, 3].map((k) => app.head.clone().fromBufferAttribute(position, i * 4 + k));
            const m = c[0].clone().add(c[1]).multiplyScalar(0.5);
            const d = [m.x - e.x, m.y - e.y, m.z - e.z]; const far = Math.hypot(...d);
            return { a: aShow.getX(i * 4), far, off: Math.acos((d[0] * e.fx + d[1] * e.fy + d[2] * e.fz) / far), tall: (c[1].y - c[0].y) / far };
          });
        };
        out.names = names();
        out.back = panel.targets.some((b) => b.id === 'back');
        out.process = quanta.process.name;
        await t.tap('right', 'a-button');
        out.next = quanta.process.name;
        // It can be held and moved; the detector stays.
        t.point(R, { x: 0.2, y: 1.2, z: -0.1 }, { x: 0.2, y: 1.2, z: -9 }); await t.frames();
        const at = () => [...quanta.matrix.elements];
        const a = at();
        R.updateButtonValue('squeeze', 1); await t.frames();
        R.position.set(0.2, 1.5, -0.1); await t.frames();
        R.updateButtonValue('squeeze', 0); await t.frames();
        out.lift = at()[13] - a[13];
        // Recenter brings it back in front.
        app.place(app.scaleName);
        out.again = Math.abs(at()[13] - a[13]);
        xrd.controllers.left.updateAxes('thumbstick', 0, -1); await t.frames(6); xrd.controllers.left.updateAxes('thumbstick', 0, 0); await t.frames();
        await t.tap('left', 'x-button'); await t.frames();
        const e = t.eye(); const w = t.world();
        out.home = !inside.on && rig.parent === scene && panel.parent === scene && app.cut === cut && Math.hypot(e.x - eye.x, e.y - eye.y, e.z - eye.z) < 0.01 && Math.hypot(w.x - world.x, w.y - world.y, w.z - world.z, w.s - world.s) < 1e-6;
        // The tour, and the end of the session, find everything in its place.
        inside.immerse.toggle(true); app.tour.start(); await t.frames();
        out.tour = !inside.on && app.tour.on && panel.parent === scene;
        inside.immerse.toggle(true); await t.frames();
        out.over = inside.on && !app.tour.on;
        app.exit();
        while (app.renderer.xr.isPresenting || !app.orbit.enabled) await new Promise((r) => setTimeout(r, 20));
        out.flat = !inside.on && rig.parent === scene && quanta.dome.visible && quanta.names.material.uniforms.uFlat.value === 1 && rig.position.length() === 0;
        return out;
      });
      check(r.there && r.back, `${id}: not in the collision: ${JSON.stringify(r)}`);
      check(r.dome === (id === 'vr'), `${id}: the void is ${r.dome ? '' : 'not '}around it`);
      check(r.names.length > 4 && r.names.every((n) => n.a > 0.9 && n.far > 0.4 && n.far < 4 && n.off < 0.9 && n.tall > 0.02 && n.tall < 0.08), `${id}: names ${JSON.stringify(r.names)}`);
      check(r.next !== r.process, 'the next event has the same process');
      near(r.lift, 0.3, 0.02, `${id}: it did not follow the hand`);
      near(r.again, 0, 0.01, `${id}: not back in front`);
      check(r.home, `${id}: not back where one was`);
      check(r.tour && r.over && r.flat, `${id}: ${JSON.stringify(r)}`);
      clean(page);
    }
  },

  async 'going into the collision goes dark for a moment, never longer'() {
    const page = await open({ motion: 'no-preference' });
    await enter(page);
    const r = await page.evaluate(async () => {
      const { immerse } = app.inside;
      app.renderer.setAnimationLoop(null);
      const walk = (s) => { let most = 0; for (let k = 0; k < s * 60; k++) { immerse.step(1 / 60); if (immerse.veil.visible) most = Math.max(most, immerse.veil.material.opacity); } return [app.inside.on, most, immerse.veil.visible].join(); };
      const out = [];
      immerse.toggle(); out.push(walk(1));
      immerse.toggle(); out.push(walk(1));
      immerse.toggle(); walk(0.1); immerse.toggle(); out.push(walk(1)); // changed their mind
      return out;
    });
    check(r[0] === 'true,1,false' && r[1] === 'false,1,false' && r[2].startsWith('false,') && r[2].endsWith(',false'), r.join(' | '));
    clean(page);
  },

  async 'the menu clears the table-top model, and a hand can move it'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      t.slowClock();
      app.place('table'); await t.frames();
      const inv = app.rig.matrixWorld.clone();
      const v = app.head.clone();
      const seen = (x, y, z, m) => { // as angles from the head: to the left, up
        v.set(x, y, z).applyMatrix4(m).applyMatrix4(inv.copy(app.rig.matrixWorld).invert()).sub(app.head);
        return [Math.atan2(-v.x, -v.z), Math.atan2(v.y, Math.hypot(v.x, v.z)), v.length()];
      };
      // The right edge of the menu against the left edge of the detector.
      const right = Math.min(...[-0.344, 0, 0.344].map((y) => seen(0.28, y, 0, app.panel.matrixWorld)[0]));
      let left = -9;
      for (let i = 0; i < 48; i++) for (const z of [-5.9, 5.9]) left = Math.max(left, seen(5.9 * Math.cos(i * Math.PI / 24), 5.9 * Math.sin(i * Math.PI / 24), z, app.world.matrix)[0]);
      // Take it by the bar and carry it to the right.
      const R = xrd.controllers.right;
      const at = () => app.panel.position.toArray();
      const from = { x: 0.2, y: 1.2, z: -0.1 };
      const bar = app.panel.bar.position.clone().applyMatrix4(app.panel.matrixWorld).applyMatrix4(inv.copy(app.rig.matrixWorld).invert());
      const out = {};
      const event = app.eventIndex; const cut = app.cut; const world = t.world();
      for (const [name, hold] of [['trigger', 'trigger'], ['grip', 'squeeze']]) {
        t.point(R, from, bar); await t.frames();
        out[`${name}Bar`] = app.panel.bar.scale.x > 1;
        const a = at();
        R.updateButtonValue(hold, 1); await t.frames();
        const b = at();
        const to = { x: bar.x + 0.5, y: bar.y + 0.2, z: bar.z };
        t.point(R, from, to); await t.frames();
        const c = at();
        R.updateButtonValue(hold, 0); await t.frames();
        t.point(R, from, { x: 0.2, y: 1.2, z: 5 }); await t.frames();
        out[name] = [Math.hypot(...a.map((x, i) => x - b[i])), Math.hypot(...b.map((x, i) => x - c[i])), Math.hypot(...c.map((x, i) => x - at()[i]))];
        // Hidden and shown again it is where it was put.
        app.togglePanel(false); app.togglePanel(true); await t.frames();
        out[`${name}Again`] = Math.hypot(...c.map((x, i) => x - at()[i]));
        app.spots = {}; app.placePanel();
      }
      const w = t.world();
      return { ...out, gap: right - left, same: event === app.eventIndex && cut === app.cut && w.x === world.x && w.s === world.s };
    });
    check(r.gap > 0, `the menu covers the model by ${-r.gap} rad`);
    for (const k of ['trigger', 'grip']) {
      check(r[`${k}Bar`], 'the bar does not show that it can be held');
      near(r[k][0], 0, 0.01, `${k}: jump on taking hold`);
      check(r[k][1] > 0.3, `${k}: the menu did not follow: ${r[k][1]}`);
      near(r[k][2], 0, 1e-3, `${k}: moved after letting go`);
      near(r[`${k}Again`], 0, 0.01, `${k}: not where it was left`);
    }
    check(r.same, 'moving the menu did something else as well');
    clean(page);
    return `${r.gap.toFixed(2)} rad between them`;
  },

  async 'the table-top model is at a good height for whoever stands or sits there'() {
    const page = await open();
    await enter(page);
    const at = await page.evaluate(async () => {
      const out = [];
      for (const eyes of [1.75, 1.3, 1.0]) { xrd.position.y = eyes; await t.frames(); app.place('table'); await t.frames(); out.push(t.world().y); }
      app.place('life'); await t.frames(); out.push(t.world().y);
      return out;
    });
    [1.0, 0.75, 0.62, 0].forEach((y, i) => near(at[i], y, 0.005, ['standing', 'a child', 'low', 'life-size'][i]));
    clean(page);
  },

  async 'a tap brings back a menu that was left behind, and no other'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      t.slowClock();
      const { right } = xrd.controllers;
      const at = () => app.panel.position.toArray();
      const gap = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
      const look = (yaw) => xrd.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
      // Away from everything, so that it is a tap and nothing else.
      const tap = async () => { const a = at(); t.point(right, { x: 0.2, y: 1.2, z: 0 }, { x: 0.2, y: 9, z: 0.5 }); await t.frames(); await t.tap('right', 'trigger'); return gap(a, at()); };
      const far = () => { const e = t.eye(); return Math.hypot(app.panel.position.x - e.x, app.panel.position.z - e.z); };
      const out = { near: await tap() };
      look(-0.2); await t.frames(); out.glance = await tap();
      look(-1.2); await t.frames(); out.turned = await tap(); out.again = await tap(); look(0);
      await t.frames(); app.placePanel();
      // Put somewhere within reach it stays there.
      app.spots[app.scenery] = [0.3, 1.2, 0]; app.placePanel(); await t.frames();
      out.put = await tap(); out.kept = !!app.spots[app.scenery];
      app.spots[app.scenery] = [0.3, 2.4, 0]; app.placePanel(); await t.frames();
      out.away = await tap(); const a = at(); app.run.start(); await t.frames(); out.run = gap(a, at()); app.run.end();
      app.rig.position.x += 3; await t.frames();
      out.walked = await tap(); out.far = far(); out.gone = !app.spots[app.scenery];
      // In the collision it comes farther to the side by itself.
      await t.tap('left', 'x-button'); await t.frames();
      look(0.05); await t.frames(); out.inside = await tap();
      return out;
    });
    for (const k of ['near', 'glance', 'again', 'put', 'away', 'run', 'inside']) check(r[k] < 1e-6, `${k}: it moved: ${JSON.stringify(r)}`);
    check(r.turned > 0.5 && r.kept && r.walked > 2 && r.gone, JSON.stringify(r));
    near(r.far, 0.95, 0.01, 'how far it is then');
    clean(page);
  },

  async 'a headset gets softer shadows and baked light, and the page gets its own back'() {
    const page = await open({ full: true });
    await page.evaluate(() => { app.stats.shed = () => {}; }); // software drawing would give the light up
    await enter(page);
    // Drawn in software, 48 pictures of the hall for the 48 directions would take a minute
    // and starve the test beside this one. The light is gathered without them.
    await page.evaluate(() => { app.scene.visible = false; });
    await page.waitForFunction(() => app.light.uBaked.value === 1, null, { timeout: 60000 });
    await page.evaluate(async () => { await app.gear; app.scene.visible = true; await t.frames(1); });
    const r = await page.evaluate(async () => {
      const { renderer, bake, light } = app;
      app.renderer.setAnimationLoop(null);
      // The grid at two places: in the opening one sees the room, in the iron one does not.
      const at = (x, y, z) => {
        const [i, j, k] = [x, y, z].map((c) => Math.floor((c / 12.8 + 0.5) * 80));
        const px = new Uint16Array(4);
        renderer.readRenderTargetPixels(bake.grid, i + 80 * (k % 9), j + 80 * Math.floor(k / 9), 1, 1, px);
        const h = px[3]; const e = (h >> 10) & 31; // a half float
        return e ? 2 ** (e - 15) * (1 + (h & 1023) / 1024) : (h & 1023) / 2 ** 24;
      };
      return { open: at(3, 3, 0), solid: at(-3.6, -3.6, 0), fine: light.uFine.value, key: light.uKey.value.y, calls: renderer.info.render.calls, held: app.input.hands.reduce((n, h) => { if (h.real.visible) h.real.traverse((o) => { n += o.isMesh ? 2 : 0; }); return n; }, 0) };
    });
    check(r.open > 0.3 && r.open <= 1 && r.solid < 0.05, `sees ${r.open} of the room in the opening, ${r.solid} in the iron`);
    check(r.fine === 1.8 && r.held === 24 && r.calls - r.held <= 44, JSON.stringify(r)); // the controllers, and all the rest
    const after = await page.evaluate(async () => {
      app.exit();
      await new Promise((ok) => { const f = () => (app.renderer.xr.isPresenting || app.orbit.enabled === false ? setTimeout(f, 20) : ok()); f(); });
      app.frame(app.last + 16);
      const { uFine, uBaked, uKey } = app.light;
      return { fine: uFine.value, baked: uBaked.value, key: uKey.value.y };
    });
    check(after.fine === 1 && after.baked === 0 && after.key < r.key, JSON.stringify(after));
    clean(page);
    return `${r.calls} draws for two eyes`;
  },

  async 'the controllers look like the real ones, sit in the hands and move'() {
    for (const id of ['vr', 'ar']) {
      const asked = [];
      const page = await open({ full: !!shots && id === 'vr' });
      page.on('request', (r) => asked.push(r.url()));
      await enter(page, id);
      await page.waitForFunction(() => app.input.hands.every((h) => h.real.model));
      const r = await page.evaluate(async () => {
        const { left, right } = xrd.controllers;
        const q = app.headQuat.clone().setFromAxisAngle(app.head.clone().set(0.6, 0.64, 0.48), 0.7);
        for (const [c, x] of [[left, -0.2], [right, 0.25]]) { c.position.set(x, 1.3, -0.35); c.quaternion.set(q.x, q.y, q.z, q.w); }
        // Where the emulator says that the grips are, in the space of the page.
        let grips;
        const { update } = app.input;
        app.input.update = function (dt, frame, space, session) {
          grips = [...session.inputSources].map((s) => [s.handedness, frame.getPose(s.gripSpace, space).transform.matrix, frame.getPose(s.targetRaySpace, space).transform.matrix]);
          return update.call(this, dt, frame, space, session);
        };
        await t.frames();
        const out = { off: [], apart: [], seen: [], parts: {} };
        const far = (m, e) => Math.max(...m.map((v, i) => Math.abs(v - e[i])));
        for (const [side, grip, ray] of grips) {
          const h = app.input.hands[side === 'right' ? 1 : 0];
          h.real.updateMatrix();
          out.off.push(far([...grip], h.real.matrix.elements)); out.apart.push(far([...ray], h.real.matrix.elements));
          out.seen.push([h.real.side === side, h.real.visible, h.body.visible, h.ray.visible, h.real.parent === app.rig].join());
        }
        // One thing at a time: what moves, and back.
        const nodes = (h) => { const all = {}; h.real.traverse((o) => { if (o.name.endsWith('_pressed_value')) all[o.name.replace('_pressed_value', '')] = [...o.position.toArray(), ...o.quaternion.toArray()]; }); return all; };
        for (const [side, i] of [['left', 0], ['right', 1]]) {
          const h = app.input.hands[i]; const c = xrd.controllers[side];
          const moved = async (on, off) => { const a = nodes(h); on(); await t.frames(); const b = nodes(h); off(); await t.frames(); const z = nodes(h); return Object.keys(a).filter((k) => far(a[k], b[k]) > 1e-4).join('+') + (Object.keys(a).some((k) => far(a[k], z[k]) > 1e-6) ? ' and stays' : ''); };
          const b = (name) => moved(() => c.updateButtonValue(name, 1), () => c.updateButtonValue(name, 0));
          const a = (x, y) => moved(() => c.updateAxes('thumbstick', x, y), () => c.updateAxes('thumbstick', 0, 0));
          out.parts[side] = [await b('trigger'), await b('squeeze'), await b('thumbstick'), await a(1, 0), await a(0, 1), await b(i ? 'a-button' : 'x-button'), await b(i ? 'b-button' : 'y-button')];
        }
        return out;
      });
      for (const [i, d] of r.off.entries()) check(d < 1e-5 && r.apart[i] > 0.02, `${id}: ${d} off the grip, ${r.apart[i]} off the ray`);
      check(r.seen.join(' ') === 'true,true,false,true,true true,true,false,true,true', `${id}: ${r.seen.join(' ')}`);
      const want = (low, high) => ['trigger', 'squeeze', 'thumbstick', 'thumbstick_xaxis', 'thumbstick_yaxis'].map((k) => `xr_standard_${k}`).concat(low, high).join();
      check(r.parts.left.join() === want('x_button', 'y_button') && r.parts.right.join() === want('a_button', 'b_button'), `${id}: ${JSON.stringify(r.parts)}`);
      check(!asked.some((u) => /\.glb$/.test(u)), `${id}: something was loaded during the session`);
      if (shots) {
        await page.evaluate(async () => {
          app.togglePanel(false);
          xrd.position.set(0, 1.6, 0);
          for (const [c, x] of [[xrd.controllers.left, -0.09], [xrd.controllers.right, 0.09]]) { c.position.set(x, 1.47, -0.2); c.quaternion.set(0, 0, 0, 1); }
          await t.frames();
        });
        await page.screenshot({ path: `${shots}/controllers-${id}.png` });
      }
      // Put down for bare hands, and taken up again.
      const swap = await page.evaluate(async () => {
        const now = () => app.input.hands.map((h) => [h.real.visible, h.body.visible, h.ray.visible].join());
        const out = [];
        for (const mode of ['hand', 'controller']) { xrd.primaryInputMode = mode; await t.frames(5); out.push(...now()); }
        app.exit();
        while (app.renderer.xr.isPresenting) await new Promise((ok) => setTimeout(ok, 20));
        out.push(...now());
        return out.join(' ');
      });
      check(swap === 'false,false,true false,false,true true,false,true true,false,true false,false,false false,false,false', `${id}: ${swap}`);
      clean(page);
    }
  },

  async 'a controller held up in front of the face tells what its buttons do'() {
    for (const id of ['vr', 'ar']) {
      const page = await open({ full: !!shots && id === 'vr' });
      await enter(page, id);
      await page.waitForFunction(() => app.input.hands.every((h) => h.real.model));
      const r = await page.evaluate(async () => {
        const { left, right } = xrd.controllers;
        xrd.position.set(0, 1.6, 0);
        const tips = app.input.hands.map((h) => h.tips);
        const wait = async (f) => { for (let i = 0; i < 200 && !f(); i++) await t.frames(1); return f(); };
        const now = () => tips.map((p) => p.visible).join();
        const put = (dx, y, z) => { left.position.set(-dx, y, z); right.position.set(dx, y, z); };
        const out = {};
        put(0.2, 1.05, -0.35); await t.frames(5); // at work
        await new Promise((ok) => setTimeout(ok, 500)); out.low = now();
        put(0.1, 1.5, -0.33); await wait(() => tips.every((p) => p.show === 1)); out.up = now();
        out.words = tips.map((p) => p.words.join('|'));
        // The words are on the outer side of each, in rows that keep clear of each other, and the lines start at the buttons.
        out.rows = tips.map((p) => {
          const { position: q, aLook } = p.geometry.attributes;
          const rows = [];
          for (let v = 0; v < q.count; v += 16) {
            const text = [12, 13, 14, 15].map((k) => [q.getX(v + k), q.getY(v + k)]);
            rows.push({ x: text.map((c) => c[0]), y: text.reduce((a, c) => a + c[1], 0) / 4, spot: [q.getX(v), q.getY(v), q.getZ(v)], kind: aLook.getZ(v + 12) });
          }
          const c = p.out < 0 ? left.position.x : right.position.x;
          const near = Math.max(...rows.map(({ spot }) => Math.hypot(spot[0] - c, spot[1] - 1.5, spot[2] + 0.33)));
          return { outer: rows.every((w) => w.kind === 0 && w.x.every((x) => (x - c) * p.out > 0.04)), apart: Math.min(...rows.slice(1).map((w, i) => rows[i].y - w.y)), near };
        });
        app.togglePanel(false); await t.frames(3); out.menu = tips[0].words[4];
        right.updateButtonValue('squeeze', 1); await wait(() => !tips[1].visible); out.held = now();
        right.updateButtonValue('squeeze', 0);
        put(0.2, 1.05, -0.35); await wait(() => !tips[0].visible && !tips[1].visible); out.down = now();
        put(0.1, 1.5, -0.33); await wait(() => tips.every((p) => p.show === 1));
        return out;
      });
      if (shots) await page.screenshot({ path: `${shots}/tips-${id}.png` });
      check(r.low === 'false,false' && r.up === 'true,true' && r.held === 'true,false' && r.down === 'false,false', `${id}: ${JSON.stringify(r)}`);
      check(/Walk\|Into the collision\|Hide the menu$/.test(r.words[0]) && r.menu === 'Show the menu' && (id === 'vr' ? /Look around.*\|Next event\|Previous event$/ : /Turn the detector.*\|Next event\|Previous event$/).test(r.words[1]), `${id}: ${r.words}`);
      check(r.rows.every((w) => w.outer && w.apart > 0.015 && w.near < 0.12), `${id}: ${JSON.stringify(r.rows)}`);
      clean(page);
    }
  },

  async 'a session that starts with bare hands gets its controllers when they are picked up'() {
    // A headset that could not be told before, with a name of its own first in the list.
    const page = await open({ });
    const r = await page.evaluate(async () => {
      const { Controller } = { Controller: app.input.hands[0].real.constructor };
      const { base, ready } = app.input.hands[0].real;
      const pick = async (profiles) => { const c = new Controller('right', base, ready); await c.load(profiles); return c.asked; };
      return [await pick(['meta-quest-9', 'oculus-touch-v3', 'generic-trigger']), await pick(['meta-quest-touch-pro', 'oculus-touch-v3']), await pick(['pico-4', 'generic-trigger'])];
    });
    check(r.join() === 'oculus-touch-v3,meta-quest-touch-pro,meta-quest-touch-plus', r.join());
    await page.evaluate(() => { xrd.primaryInputMode = 'hand'; for (const h of app.input.hands) { const { real } = h; if (real.model) real.remove(real.model); real.model = real.asked = null; real.made = {}; } });
    await enter(page);
    const hands = await page.evaluate(async () => { await t.frames(5); return app.input.hands.map((h) => [!!h.real.asked, h.real.visible, h.body.visible].join()).join(' '); });
    check(hands === 'false,false,false false,false,false', `with bare hands: ${hands}`);
    await page.evaluate(() => { xrd.primaryInputMode = 'controller'; });
    await page.waitForFunction(() => app.input.hands.every((h) => h.real.visible && !h.body.visible && h.real.children.length === 1));
    clean(page);
  },

  async 'without a model a plain handle stands for the controller'() {
    const page = await open({ route: (p) => p.route('**/*.glb', (r) => r.fulfill({ status: 404, body: '' })) });
    await enter(page);
    const now = () => page.evaluate(async () => { await t.frames(5); return app.input.hands.map((h) => [h.real.visible, h.body.visible, h.ray.visible].join()).join(' '); });
    check(await now() === 'false,true,true false,true,true', `no model: ${await now()}`);
    await page.evaluate(async () => { t.aim('right', 'next'); await t.frames(); await t.tap('right', 'trigger'); });
    check(await page.evaluate(() => app.eventIndex === 1), 'it cannot press');
    check(page.errors.every((e) => /404/.test(e)), page.errors.join(' | '));
  },

  async 'a controller or a hand out of sight leaves no blob behind'() {
    const page = await open();
    await enter(page);
    await page.waitForFunction(() => app.input.hands.every((h) => h.real.visible));
    const r = await page.evaluate(async () => {
      const out = {};
      const { update } = app.input;
      let fake = {};
      app.input.update = function (dt, frame, space, session) {
        const f = {
          getPose: (a, b) => { const p = frame.getPose(a, b); return p && [...session.inputSources].some((q) => q.gripSpace === a) && fake.grip ? fake.grip(p) : p; },
          getJointPose: (...a) => frame.getJointPose(...a),
          fillPoses: (joints, s, at) => { const ok = frame.fillPoses(joints, s, at); return fake.joints ? fake.joints(at) ?? true : ok; },
        };
        return update.call(this, dt, f, space, session);
      };
      const now = () => app.input.hands.map((h) => [h.real.visible, h.body.visible, h.skin.visible].join()).join(' ');
      const after = async (f, n = 12) => { fake = f; await t.frames(n); return now(); };
      const until = async (s) => { for (let i = 0; i < 200 && now() !== s; i++) await t.frames(); return now(); };
      const both = 'true,false,false true,false,false'; const drawn = 'false,false,true false,false,true';
      const moved = (p, x, y, z, emulatedPosition = false) => ({ emulatedPosition, transform: { position: { x, y, z }, orientation: p.transform.orientation } });
      // The grip is not known; it is only guessed for a while, and for a moment; it is in the face.
      out.none = await after({ grip: () => null }); out.back = await after({});
      // The emulator says of all it knows that it guessed.
      const guess = { grip: (p) => ({ emulatedPosition: true, transform: p.transform }) };
      const sight = { grip: (p) => ({ emulatedPosition: false, transform: p.transform }) };
      await after(sight, 3);
      out.moment = await after(guess, 2); out.guess = await until('false,false,false false,false,false'); out.again = await after(sight, 2);
      out.face = await after({ grip: (p) => moved(p, app.head.x, app.head.y, app.head.z - 0.05) });
      // One that only ever guesses is still drawn.
      app.input.reset(); fake = guess; await t.frames(); while (app.input.hands.some((h) => h.lost < 0.5)) await t.frames(); out.never = now();
      fake = {}; xrd.primaryInputMode = 'hand'; out.hands = await until(drawn);
      out.lump = await after({ joints: (at) => { for (let i = 1; i < 25; i++) at.copyWithin(16 * i, 0, 16); } });
      out.touch = app.input.hands.some((h) => h.skin.sure || h.near);
      fake = {}; out.hands2 = await until(drawn);
      out.one = await after({ joints: (at) => { at.set([0, 0, 0], 16 * 9 + 12); } }); // a single joint on the floor
      out.nan = await after({ joints: (at) => { at.fill(NaN, 16 * 20); } });
      out.floor = await after({ joints: (at) => { for (let i = 0; i < 25; i++) at[16 * i + 13] -= 2; } });
      fake = {}; out.hands3 = await until(drawn);
      out.zero = await after({ joints: (at) => { at.fill(0); } });
      fake = {}; xrd.primaryInputMode = 'controller'; out.end = await until(both);
      return out;
    });
    const gone = 'false,false,false false,false,false'; const both = 'true,false,false true,false,false'; const drawn = 'false,false,true false,false,true';
    check([r.none, r.guess, r.face].every((s) => s === gone) && [r.back, r.moment, r.again, r.never, r.end].every((s) => s === both), `the controllers: ${JSON.stringify(r)}`);
    check([r.lump, r.one, r.nan, r.floor, r.zero].every((s) => s === gone) && [r.hands, r.hands2, r.hands3].every((s) => s === drawn) && !r.touch, `the hands: ${JSON.stringify(r)}`);
    clean(page);
  },

  async 'bare hands: pinch presses and recalls the panel'() {
    const page = await open();
    await page.evaluate(() => { xrd.primaryInputMode = 'hand'; });
    await enter(page);
    const r = await page.evaluate(async () => {
      t.slowClock();
      const h = xrd.hands.right;
      const pinch = async () => { h.updatePinchValue(1); await t.frames(); h.updatePinchValue(0); await t.frames(); };
      // A hand's ray is offset from its wrist: search the pose that lands on it.
      const b = app.panel.targets.find((q) => q.id === 'next');
      const w = app.panel.position.clone().set((b.x + b.w / 2 - 280) / 1000, (app.panel.canvas.height / 4 - b.y - b.h / 2) / 1000, 0).applyMatrix4(app.panel.matrixWorld);
      const local = w.applyMatrix4(app.rig.matrixWorld.clone().invert());
      const wrist = { x: 0.2, y: 1.2, z: -0.1 };
      const to = { x: local.x, y: local.y, z: local.z };
      for (let i = 0; i < 8; i++) {
        t.point(h, wrist, to); await t.frames(2);
        const k = app.input.hands[1];
        const inv = app.rig.matrixWorld.clone().invert();
        const o = k.origin.clone().applyMatrix4(inv); const d = k.dir.clone().transformDirection(inv);
        const s = local.clone().sub(o).length();
        const miss = local.clone().sub(o.addScaledVector(d, s));
        to.x += miss.x; to.y += miss.y; to.z += miss.z;
      }
      const hover = app.panel.hover?.id;
      await pinch();
      const i = app.eventIndex;
      app.togglePanel(false); t.point(h, wrist, { x: 0.2, y: 1.2, z: 5 }); await t.frames();
      await pinch();
      return { hover, i, shown: app.panel.visible };
    });
    check(r.hover === 'next' && r.i === 1, JSON.stringify(r));
    check(r.shown, 'pinch did not bring the panel back');
    clean(page);
  },

  async 'bare hands can be seen, press the menu with a fingertip, and tell what they can do'() {
    const page = await open();
    await page.evaluate(() => { xrd.primaryInputMode = 'hand'; });
    await enter(page);
    await page.waitForFunction(() => app.input.hands.every((h) => h.skin.visible), null, { timeout: 20000 });
    const r = await page.evaluate(async () => {
      const { panel, input, rig } = app;
      const [, k] = input.hands;
      const h = xrd.hands.right;
      const out = { near: [panel.scale.x, panel.position.distanceTo(app.head.clone().applyMatrix4(rig.matrixWorld))] };
      let clicks = 0;
      app.music.foley = { ...app.music.foley, tick: () => { clicks++; }, thud() {}, strain() {}, place() {}, move() {}, hum() {}, out: app.music.foley?.out };
      // Each bone is where the headset has the joint.
      const bone = k.skin.bones['index-finger-tip'];
      const V = panel.position.constructor;
      rig.updateMatrixWorld(true);
      out.bone = new V().setFromMatrixPosition(bone.matrixWorld).distanceTo(k.skin.tip.clone().applyMatrix4(rig.matrixWorld));
      // The fingertip so many m in front of a button.
      h.quaternion.set(0, 0, 0, 1);
      const to = async (id, far) => {
        const b = panel.targets.find((q) => q.id === id);
        const want = new V((b.x + b.w / 2 - 280) / 1000, (395 - b.y - b.h / 2) / 1000, far / panel.scale.x).applyMatrix4(panel.matrixWorld).applyMatrix4(rig.matrixWorld.clone().invert());
        for (let i = 0; i < 2; i++) { const p = k.skin.tip; h.position.set(h.position.x + want.x - p.x, h.position.y + want.y - p.y, h.position.z + want.z - p.z); await t.frames(2); }
      };
      await to('next', 0.05);
      out.over = [k.near, panel.hover?.id, k.ray.visible, app.eventIndex];
      await to('next', 0.002); await to('next', -0.01); await to('next', 0.005); // pressed once, however long it stays
      out.once = app.eventIndex;
      await to('next', 0.03); await to('next', 0.002);
      out.twice = [app.eventIndex, clicks];
      await to('next', 0.3); await to('next', -0.1); await to('next', 0.002); // from behind it presses nothing
      out.behind = app.eventIndex;
      await to('cut45', 0.05); await to('cut45', 0.003);
      out.cut = app.cut;
      await to('next', 0.3);
      // A pinch that is held does not pull the detector along.
      h.position.set(0.3, 1.0, -0.3); await t.frames(3);
      h.updatePinchValue(1); await new Promise((ok) => { setTimeout(ok, 400); }); await t.frames(3);
      const was = app.world.matrix.elements[13];
      for (let i = 1; i <= 10; i++) { h.position.set(0.3, 1.0 + 0.01 * i, -0.3); await t.frames(); }
      for (let i = 0; i < 40; i++) await t.frames();
      out.pull = app.world.matrix.elements[13] - was;
      h.updatePinchValue(0); await t.frames();
      // Held up in front of the face.
      app.togglePanel(false);
      h.quaternion.set(0.5, 0, 0, 0.866); h.position.set(0.13, 1.5, -0.33);
      for (let i = 0; i < 300 && k.tips.show < 1; i++) await t.frames();
      out.tips = [k.tips.visible, k.tips.words.length, k.tips.geometry.drawRange.count];
      app.togglePanel(true);
      // The controllers again: the menu goes back to where a ray is at ease.
      xrd.primaryInputMode = 'controller'; await t.frames(5);
      out.back = [input.hands.some((o) => o.skin.visible), panel.scale.x, k.tips.words.length];
      return out;
    });
    const all = JSON.stringify(r);
    check(r.near[0] === 0.55 && r.near[1] < 0.58 && r.bone < 1e-4, `where things are: ${all}`);
    check(r.over.join() === 'true,next,false,0' && r.once === 1 && r.twice.join() === '2,2' && r.behind === 2 && r.cut === 45, `a fingertip: ${all}`);
    near(r.pull, 0, 1e-9, `pulled along: ${all}`);
    check(r.tips.join() === 'true,3,72' && r.back.join().startsWith('false,1,'), `tips, and back: ${all}`);
    clean(page);
    await page.context().close();
    // In one's own room the real hands are seen, through a hole in the picture.
    const room = await open();
    await room.evaluate(() => { xrd.primaryInputMode = 'hand'; });
    await enter(room, 'ar');
    await room.waitForFunction(() => app.input.hands.every((h) => h.skin.visible), null, { timeout: 20000 });
    check(await room.evaluate(() => app.input.hands.every(({ skin }) => skin.mesh.material === skin.hole && skin.hole.opacity === 0)), 'a drawn hand over the real one');
    clean(room);
  },

  async 'look and pinch: a pointer that is there only while it is pressed'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      t.slowClock();
      const session = app.renderer.xr.getSession();
      const real = [...session.inputSources];
      const of = (hand) => real.find((s) => s.handedness === hand);
      let there = []; // as on Apple Vision Pro: nobody is there until they pinch
      Object.defineProperty(session, 'inputSources', { get: () => there });
      app.input.reset();
      // The ray comes from the eyes, and where the hand is comes with it.
      const source = (hand) => ({ handedness: hand, targetRayMode: 'transient-pointer', targetRaySpace: of(hand).targetRaySpace, gripSpace: of(hand).gripSpace, profiles: ['generic-hand-select'] });
      const tell = (type, more) => new Promise((ok) => session.requestAnimationFrame((_, frame) => { session.dispatchEvent(Object.assign(new Event(type), { frame }, more)); ok(); }));
      const down = async (s) => { there = [...there, s]; await tell('inputsourceschange', { added: [s], removed: [] }); await tell('selectstart', { inputSource: s }); await t.frames(2); };
      const up = async (s) => { await tell('selectend', { inputSource: s }); there = there.filter((o) => o !== s); await tell('inputsourceschange', { added: [], removed: [s] }); await t.frames(2); };

      const out = { none: app.input.hands.some((h) => h.tracked || h.ray.visible) };
      t.aim('right', 'next'); await t.frames(2);
      let s = source('right');
      await down(s);
      out.next = app.eventIndex;
      out.ray = app.input.hands[1].ray.visible;
      await up(s);
      out.gone = app.input.hands[1].source === null;

      // A pinch at nothing brings the menu back.
      app.togglePanel(false);
      const c = xrd.controllers;
      t.point(c.right, { x: 0.2, y: 1.2, z: 0 }, { x: 0.2, y: 1.2, z: 5 }); await t.frames(2);
      s = source('right'); await down(s); await up(s);
      out.menu = app.panel.visible;

      // Held, with one or both, it does not move the detector in VR or change its size.
      const held = async (list) => { for (const q of list) await down(q); for (const h of app.input.hands) if (h.select) h.select = performance.now() - 1000; await t.frames(2); };
      const a = source('right');
      await held([a]);
      let w = t.world();
      c.right.position.x += 0.3; await t.frames(3);
      { const v = t.world(); out.moved = Math.hypot(v.x - w.x, v.y - w.y, v.z - w.z); }
      await up(a);
      c.left.position.set(-0.2, 1.2, 0); c.right.position.set(0.2, 1.2, 0); await t.frames(2);
      const b = [source('left'), source('right')];
      await held(b);
      w = t.world();
      c.left.position.x = -0.1; c.right.position.x = 0.1; await t.frames(3);
      out.size = t.world().s / w.s;
      for (const q of b) await up(q);
      out.free = app.input.grabbing === 0 && app.input.hands.every((h) => !h.source);
      return out;
    });
    check(!r.none && r.next === 1 && !r.ray && r.gone, JSON.stringify(r));
    check(r.menu, 'a pinch did not bring the menu back');
    check(r.moved === 0 && Math.abs(r.size - 1) < 1e-6 && r.free, JSON.stringify(r));
    clean(page);
  },

  async 'kiosk: it shows itself, asks people to take over, and starts over when they are gone'() {
    const page = await open({ headset: false, query: '?nolens&kiosk' });
    const r = await page.evaluate(async () => {
      const k = app.kiosk;
      const until = async (f) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((ok) => { setTimeout(ok, 10); }); return f(); };
      const out = {};
      out.tour = await until(() => k.phase === 'tour' && app.tour.on && app.tour.playing);
      out.told = document.getElementById('invite').textContent;
      app.tour.go(99);
      out.run = await until(() => k.phase === 'run' && app.run.playing);
      k.t = 1e3;
      out.ask = await until(() => k.phase === 'ask' && !app.run.on);
      k.t = 1e3;
      out.again = await until(() => k.phase === 'tour' && app.tour.on);
      return out;
    });
    check(r.tour && r.run && r.ask && r.again && r.told === 'Use the mouse to explore MAIA yourself.', JSON.stringify(r));

    // A button of the tour goes on with the tour; a touch elsewhere ends the show.
    await page.click('#t-next');
    const own = await page.evaluate(() => [app.kiosk.guest, app.tour.on, app.tour.i]);
    check(own.join() === 'true,true,1', `next: ${own}`);
    // The reset button gives the show from the start, and so does its key.
    await page.click('#reset');
    const over = () => page.evaluate(() => [app.kiosk.guest, app.kiosk.phase, app.tour.on, app.tour.i, document.getElementById('reset').title].join());
    check(await over() === 'false,tour,true,0,Start over (R)', `reset: ${await over()}`);
    await page.evaluate(() => app.kiosk.go('ask'));
    await page.keyboard.press('r');
    check(await over() === 'false,tour,true,0,Start over (R)', `R: ${await over()}`);
    await page.mouse.click(400, 150);
    const taken = await page.evaluate(() => [app.kiosk.guest, app.tour.on, document.getElementById('invite').hidden]);
    check(taken.join() === 'true,false,true', `touch: ${taken}`);

    // A visitor changes all sorts of things and walks away.
    const left = await page.evaluate(async () => {
      app.setCut(180); app.toggleGroup(1); app.toggleLattice(false); app.toggleLabels(); app.stepEvent(3); app.music.set({ on: false }); app.options.toggle(true);
      document.querySelector('#keys input').click(); document.querySelector('#exhibit details').open = true;
      const kept = app.kiosk.guest && app.shown[1] === false;
      app.kiosk.idle = 1e3;
      for (let i = 0; i < 300 && app.kiosk.guest; i++) await new Promise((ok) => { setTimeout(ok, 10); });
      const { tour } = app;
      const now = { kept, tour: tour.on, guest: app.kiosk.guest, open: app.options.isOpen, shown: app.shown.every(Boolean), lattice: app.showLattice, labels: app.showLabels, event: app.eventIndex, sound: app.music.on, cut: tour.saved.cut, keys: app.options.keys && document.querySelector('#keys input').checked && localStorage.getItem('maia-keys') !== 'off', unfolded: !!document.querySelector('#options details[open]') };
      return now;
    });
    check(JSON.stringify(left) === JSON.stringify({ kept: true, tour: true, guest: false, open: false, shown: true, lattice: true, labels: true, event: 0, sound: true, cut: 90, keys: true, unfolded: false }), JSON.stringify(left));
    // Before that they are asked for 20 seconds, and whatever they do keeps it theirs.
    await page.mouse.click(400, 150);
    const asked = (idle) => page.evaluate(async (idle) => {
      app.kiosk.idle = idle;
      await t.turns(2);
      await Promise.allSettled(document.querySelector('footer').getAnimations().map((a) => a.finished));
      const invite = document.getElementById('invite');
      return [app.kiosk.guest, invite.hidden ? '' : invite.textContent, getComputedStyle(document.querySelector('footer')).opacity].join('|');
    }, idle);
    check(await asked(60) === 'true||1', `too early: ${await asked(60)}`);
    check(await asked(71) === 'true|Still there? Move the mouse to continue.|0', `not asked: ${await asked(71)}`);
    await page.mouse.move(300, 160);
    await page.waitForFunction(() => document.getElementById('invite').hidden && app.kiosk.guest);
    check(await asked(0) === 'true||1', 'the question stays');
    await asked(75);
    check((await asked(91)).startsWith('false|Use the mouse'), `it does not start over: ${await asked(91)}`);
    // Links do not lead away, but for the one in the options that ends this.
    await page.evaluate(() => document.querySelector('.title a').click());
    await page.waitForTimeout(100);
    check(page.context().pages().length === 1 && page.url().includes('kiosk'), 'a link led away');
    const ways = () => page.evaluate(() => [...document.querySelectorAll('#exhibit a')].filter((a) => getComputedStyle(a).display !== 'none').map((a) => a.textContent).join());
    check(await ways() === 'Leave kiosk mode', await ways());
    await page.evaluate(() => document.querySelector('#exhibit .off').click());
    await page.waitForURL((u) => !u.search);
    await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 45000 });
    check(await page.evaluate(() => !app.kiosk) && await ways() === 'Start kiosk mode,Start the ride as a kiosk', 'still in kiosk mode');
    clean(page);
  },

  async 'a kiosk on a large screen has larger words, upright or not'() {
    const page = await open({ headset: false, query: '?nolens&kiosk' });
    for (const [width, height, least] of [[1920, 1080, 19], [1080, 1920, 22], [3840, 2160, 38], [2160, 3840, 38], [1280, 800, 16], [844, 390, 13]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => app.camera.aspect === w / h, [width, height]);
      const r = await page.evaluate(() => {
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const inside = (b) => b.width > 0 && b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
        app.kiosk.show();
        const e = document.getElementById('t-text');
        const out = { size: parseFloat(getComputedStyle(e).fontSize) * (e.currentCSSZoom ?? 1), tour: inside(box('#tour')) && box('#tour').bottom <= box('footer').top };
        app.kiosk.go('run');
        out.run = inside(box('#run')) && box('#run').bottom <= box('footer').top;
        // Beside the sheet nothing lies under it.
        app.run.end();
        app.options.toggle(true);
        for (const a of document.getAnimations()) a.finish();
        const sheet = box('#options').left;
        out.beside = sheet > 0 && sheet < innerWidth ? [...document.querySelectorAll('header h1, footer button, footer .event span, footer .cut *, footer small')].filter((e) => e.getBoundingClientRect().right > sheet && getComputedStyle(e).visibility !== 'hidden').map((e) => e.id || e.tagName).join() : '';
        app.options.toggle(false);
        app.kiosk.go('ask');
        out.ask = [inside(box('#invite')), box('#invite').bottom < box('footer').top, box('#invite').top > innerHeight / 2].join();
        return out;
      });
      check(r.size >= least && r.size <= 42 && r.tour && r.run && !r.beside && r.ask === 'true,true,true', `${width} × ${height}: ${JSON.stringify(r)}`);
    }
    clean(page);
  },

  async 'kiosk: a touch that answers the question presses nothing that was there'() {
    for (const phone of [true, false]) {
      const page = await open({ headset: false, phone, query: '?nolens&kiosk' });
      await page.evaluate(() => app.kiosk.take(false));
      const spots = await page.evaluate(() => Object.fromEntries(['next', 'physics', 'open', 'explore', 'cut'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [id, [r.x + r.width * 0.8, r.y + r.height / 2]]; })));
      const press = (at) => (phone ? page.touchscreen.tap(...at) : page.mouse.click(...at));
      const now = () => page.evaluate(() => [app.kiosk.guest, app.kiosk.doubt, app.eventIndex, app.cut, app.tour.on, app.run.on, app.options.isOpen].join());
      for (const [id, at] of Object.entries(spots)) {
        await page.evaluate(() => { app.kiosk.idle = 75; });
        await page.waitForFunction(() => app.kiosk.doubt);
        await press(at);
        await page.waitForTimeout(150);
        check(await now() === 'true,false,0,90,false,false,false', `${phone ? 'touch' : 'mouse'}, ${id}: ${await now()}`);
      }
      if (!phone) { // a mouse that moves answers, too, and the click that comes right after it is part of that
        await page.evaluate(() => { app.kiosk.idle = 75; });
        await page.waitForFunction(() => app.kiosk.doubt);
        await page.evaluate(() => new Promise((ok) => { dispatchEvent(new PointerEvent('pointermove')); const wait = () => (app.kiosk.doubt ? setTimeout(wait, 1) : ok(document.getElementById('next').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })), document.getElementById('next').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))); wait(); }));
        check(await now() === 'true,false,0,90,false,false,false', `a click with the move: ${await now()}`);
      }
      await press(spots.next); // and the next one does
      await page.waitForFunction(() => app.eventIndex === 1);
      clean(page);
    }
  },

  async 'kiosk in a headset: the show, the controllers picked up, and the next head'() {
    const page = await open({ query: '?nolens&kiosk' });
    check(await page.evaluate(() => app.kiosk.way === 'enter'), 'the page does not ask to enter VR');
    await enter(page);
    const r = await page.evaluate(async () => {
      const k = app.kiosk;
      let came = 0;
      k.count = () => { came++; };
      const until = async (f) => { for (let i = 0; i < 600 && !f(); i++) await new Promise((ok) => { setTimeout(ok, 10); }); return f(); };
      const out = {};
      out.tour = await until(() => k.phase === 'tour' && app.tour.on);
      // Moving a hand is not enough before they are asked.
      const { right } = xrd.controllers;
      right.position.set(0.2, 1.0, -0.2); await t.frames(4);
      out.goes = !k.guest;
      app.tour.go(99);
      out.run = await until(() => k.phase === 'run' && app.run.playing);
      k.t = 1e3;
      out.ask = await until(() => k.phase === 'ask');
      await t.frames(4);
      out.words = [k.way, app.panel.visible, app.panel.targets.map((b) => b.id).join()];
      out.lies = !k.guest;
      right.position.set(0.2, 1.2, -0.2);
      out.up = await until(() => k.guest);
      out.free = [k.phase, app.tour.on, app.panel.visible, app.panel.targets.some((b) => b.id === 'tour'), app.panel.targets.some((b) => b.id === 'exit')].join();
      // Taken off, and put on again by someone who stands elsewhere.
      app.setCut(0); app.place('table');
      app.last -= 10000;
      out.next = await until(() => !k.guest && k.phase === 'tour' && app.tour.on);
      out.one = came === 1;
      out.cut = app.tour.saved.cut; out.scale = app.tour.saved.scale;
      // A press takes over at any time.
      t.point(right, { x: 0.2, y: 1.2, z: 0 }, { x: 0.2, y: 1.2, z: 5 }); await t.frames();
      await t.tap('right', 'trigger');
      out.press = k.guest && !app.tour.on;
      // Left alone they are asked on the menu, which goes again if it was not there.
      app.togglePanel(false);
      k.idle = 71; await t.frames(4);
      out.asked = [k.guest, k.asking, app.panel.visible, app.panel.targets.map((b) => b.id).join()].join('|');
      await t.tap('left', 'x-button');
      out.stays = k.guest && !k.asking && !app.panel.visible && k.idle < 5; app.inside.immerse.leave();
      // Put down on the table: nothing moves any more.
      await t.frames(4); k.still = 1e3; await t.frames(4);
      out.down = !k.guest && app.tour.on && k.lies && came === 1;
      // A push against the table is not a head. Lifted, turned over and put on, it is.
      app.tour.go(3); app.tour.playing = false;
      const quiet = () => came === 1 && app.tour.i === 3 && !k.worn;
      xrd.position.x += 0.05; await t.frames(2); k.still = 2; k.worn = 10; await t.frames(2);
      out.pushed = quiet();
      xrd.quaternion.set(1, 0, 0, 0); await t.frames(2); k.worn = 10; xrd.position.x += 0.05; await t.frames(2);
      out.hands = quiet();
      const wear = async (f) => { for (let i = 0; i < 400 && !f(); i++) { xrd.position.x += i % 2 ? 0.02 : -0.02; await t.frames(1); } return f(); };
      xrd.quaternion.set(0, 0, 0, 1); xrd.position.set(0.4, 1.5, 0.3);
      out.worn = await wear(() => came === 2 && app.tour.i === 0 && !k.lies);
      // Handed on: on the table for two seconds, and up again.
      const lay = async () => { await t.frames(2); k.rest = 2.5; await t.frames(2); return k.lies; };
      xrd.position.set(0.4, 0.8, 0.3);
      out.laid = await lay();
      xrd.position.set(0.3, 1.6, 0.4);
      out.swapped = await wear(() => came === 3 && !k.lies);
      // Someone who stands like a statue and then goes on is the same person.
      out.same = await lay();
      for (let i = 0; i < 6; i++) { k.worn = 10 * (k.worn > 0); xrd.position.x += 0.02; await t.frames(2); }
      out.same &&= came === 3 && !k.worn;
      return out;
    });
    check(r.tour && r.goes && r.run && r.ask && r.lies && r.up && r.next && r.one && r.press && r.down && r.pushed && r.hands && r.worn && r.laid && r.swapped && r.same, JSON.stringify(r));
    check(r.asked === 'true|Still there? Press any button to continue.|true|begin' && r.stays, `asked: ${JSON.stringify(r)}`);
    check(r.words.join() === 'controllers,true,begin' && r.free === ',false,true,true,true' && r.cut === 90 && r.scale === 'life', JSON.stringify(r));
    clean(page);
  },

  async 'kiosk in a headset: taken off, it may go on drawing for nobody'() {
    const page = await open({ query: '?nolens&kiosk' });
    await enter(page);
    const r = await page.evaluate(async () => {
      const k = app.kiosk;
      let came = 0;
      k.count = () => { came++; };
      await t.frames(3); k.take(false); await t.frames(2);
      const out = {};
      const away = async (ms) => {
        const from = app.last;
        xrd.updateVisibilityState('hidden');
        await new Promise((ok) => { setTimeout(ok, ms); });
        out.drew = app.last > from + 200;
        xrd.updateVisibilityState('visible');
        await t.frames(3);
        return [came, k.guest].join();
      };
      out.short = await away(700);
      out.long = await away(2300);
      return out;
    });
    check(r.drew, 'the emulator drew nothing meanwhile');
    check(r.short === '0,true' && r.long === '1,false', JSON.stringify(r));
    // Whoever had only one controller leaves its stick as it was.
    const sticks = await page.evaluate(async () => {
      const { left, right } = xrd.controllers;
      left.connected = false; await t.frames(4);
      right.updateButtonValue('thumbstick', 1); await t.frames(); right.updateButtonValue('thumbstick', 0); await t.frames();
      const was = app.input.swapped;
      app.kiosk.show(); await t.frames();
      return [was, app.input.swapped].join();
    });
    check(sticks === 'true,false', `the stick: ${sticks}`);
    clean(page);
  },

  async 'kiosk in a headset: both sticks held start the show over, in the ride, too'() {
    const page = await open({ query: '?nolens&kiosk=ride' });
    await page.click('#vr');
    await page.waitForFunction(() => app.ride.on && app.kiosk.phase === 'ride');
    const r = await page.evaluate(async () => {
      const k = app.kiosk;
      let [came, shows] = [0, 0];
      k.count = () => { came++; };
      const show = k.show.bind(k);
      k.show = () => { shows++; show(); };
      const { left, right } = xrd.controllers;
      const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
      const until = async (f) => { for (let i = 0; i < 400 && !f(); i++) await wait(10); return f(); };
      const out = {};
      app.ride.t = 30; await t.frames(2);
      left.updateButtonValue('thumbstick', 1); await wait(2400); out.one = shows;
      right.updateButtonValue('thumbstick', 1); await wait(900); out.short = shows;
      out.ride = await until(() => shows === 1) && app.ride.on && app.ride.t < 5;
      await wait(300); out.once = shows === 1 && k.both === -Infinity;
      left.updateButtonValue('thumbstick', 0); await until(() => k.both === 0);
      // And for a visitor who has it.
      k.free(); await wait(100); out.guest = k.guest;
      left.updateButtonValue('thumbstick', 1);
      out.again = await until(() => shows === 2) && !k.guest && app.ride.on;
      return { ...out, came };
    });
    check(r.one === 0 && r.short === 0 && r.ride && r.once && r.guest && r.again && r.came === 0, JSON.stringify(r));
    clean(page);
  },

  async 'the ride: put the headset on, and it goes by itself, in less than five minutes'() {
    const lines = JSON.parse(readFileSync(new URL('../src/vr/ride.json', import.meta.url)));
    const page = await open({ query: '?nolens&kiosk=ride', motion: 'no-preference' });
    check(await page.evaluate(() => app.kiosk.way === 'ride' && getComputedStyle(document.getElementById('ar')).display !== 'none' && app.ride.takes < 290), 'not ready for a ride');
    await page.click('#vr');
    await page.waitForFunction(() => app.ride.on && app.ride.scene && app.kiosk.phase === 'ride');
    // Nothing to press, but one's own hands are there.
    await page.evaluate(() => { xrd.primaryInputMode = 'hand'; });
    await page.waitForFunction(() => app.input.hands.every((h) => h.skin.visible && !h.ray.visible));
    await page.evaluate(async () => { xrd.primaryInputMode = 'controller'; await t.frames(3); });
    const r = await page.evaluate(async () => {
      const { ride, kiosk: k } = app;
      let came = 0;
      k.count = () => { came++; };
      k.feel = () => false;
      // A slow machine may take two seconds for a frame. That is no headset that was taken off: below, that takes ten.
      const turn = k.step.bind(k); k.step = (passed, xr) => turn(passed > 5 ? passed : Math.min(passed, 1), xr);
      const out = {};
      const { body } = ride.car;
      out.seen = [app.panel.visible, app.run.chart.visible, ride.car.visible, body.visible, app.input.hands.some((h) => h.ray.visible || h.real.visible || h.skin.visible), app.labels.visible].join();
      // Whatever is pressed, it goes on.
      // The captions stay where they are for a glance to the side, and come along with a look around.
      const { car } = ride;
      car.follow(car.rotation.y + 0.3, 1); out.aside = car.sign.rotation.y === 0;
      for (let i = 0; i < 90; i++) car.follow(car.rotation.y + 2, 1 / 30);
      out.along = Math.abs(car.sign.rotation.y - 2) < 0.06;
      for (let i = 0; i < 90; i++) car.follow(car.rotation.y, 1 / 30);
      // They gather speed and come to rest, without a jerk at either end.
      const way = [0]; const at = car.sign.rotation.y;
      for (let i = 0; i < 288; i++) { const a = car.sign.rotation.y; car.follow(car.rotation.y + at + 1, 1 / 72); way.push((car.sign.rotation.y - a) * 72); }
      out.soft = way.every((v, i) => !i || Math.abs(v - way[i - 1]) < 0.15 * Math.max(...way)) && Math.min(...way) > -1e-3 && Math.max(...way) > 0.8 && Math.abs(way.at(-1)) < 0.01;
      for (let i = 0; i < 300; i++) car.follow(car.rotation.y, 1 / 30);
      const was = app.rig.position.clone();
      // A headset that is put on may move the room. The ride stays, without the menu, and with the eyes where they belong.
      const eye = () => app.head.clone().applyMatrix4(app.rig.matrixWorld);
      xrd.position.y = 1.1;
      await t.frames(2);
      app.renderer.xr.getReferenceSpace().dispatchEvent(new Event('reset'));
      await t.frames(3);
      out.child = [eye().y, ride.car.body.getWorldPosition(was.clone()).y];
      out.kept = ride.on && !app.pending && !app.panel.visible;
      const { left, right } = xrd.controllers;
      left.updateAxes('thumbstick', 0, -1); right.updateAxes('thumbstick', 1, 0);
      await t.tap('right', 'trigger'); await t.tap('right', 'squeeze'); await t.tap('left', 'x-button'); await t.tap('left', 'y-button'); await t.tap('right', 'a-button');
      left.updateAxes('thumbstick', 0, 0); right.updateAxes('thumbstick', 0, 0);
      out.alone = ride.on && k.phase === 'ride' && !k.guest && !app.panel.visible && !app.inside.immerse.on && app.eventIndex === 0 && Math.abs(eye().x - 9.8) < 0.3;
      // All of it, at once.
      const step = ride.step.bind(ride);
      ride.step = () => {};
      const veil = app.inside.immerse.veil;
      const said = new Set(); const events = new Set(); const words = new Set(); let still; const arrow = []; const read = { [car.told]: ride.t - ride.line.parts[0].from };
      let [fast, turned, inside, ran, open, jumps, size, rate] = [0, 0, 0, 0, 0, 0, 1, 0]; // rate: how fast it grows, 1/s
      const dt = 1 / 30;
      let clicks = 0; let told = null; let faint = 1; const shifts = [];
      app.music.foley = { ...app.music.foley, tick: () => { clicks++; } , thud() {}, strain() {}, place() {}, move() {}, hum() {}, out: app.music.foley?.out };
      while (!ride.over) {
        const [at, yaw, dark] = [app.rig.position.clone(), app.rig.rotation.y, veil.material.opacity];
        step(dt);
        if (ride.over) break;
        if (ride.arrow.visible) { // how far its point is from the collision point
          const ip = app.head.clone().setFromMatrixPosition(app.world.matrix).applyMatrix4(app.rig.matrixWorld.clone().invert());
          arrow.push(ride.arrow.tip.distanceTo(ip));
        }
        // Each caption fades away, and the next is there at once.
        const ink = car.words.material.opacity;
        if (car.told !== told) { if (told) shifts.push([faint, ink]); told = car.told; }
        faint = ink;
        // The story: two photons in the dark and again afterwards, a detector that is taken away and comes back.
        const { uShow, uLit } = app.detector.uniforms;
        const parts = app.groups.map((_, i) => uShow.value[i] * uLit.value[i]);
        const story = (out.story ??= { home: '', least: 9, back: [], quiet: false, music: [] });
        if (!story.music.includes(app.music.part)) story.music.push(app.music.part);
        if (ride.line.id === 'home' && ride.t > ride.line.t + 4) story.home = [app.run.on, app.showEvent, app.eventIndex, app.shot.event.title, app.shot.front > 1e8, Math.max(...parts) < 0.2].join();
        if (ride.line.id === 'caught' && ride.t > ride.line.t + 4) story.caught = app.groups.filter((_, i) => parts[i] > 0.5).map((g) => g.id).join();
        if (ride.line.id === 'plan') { story.least = Math.min(story.least, parts.filter((v) => v > 0).length); story.quiet = !app.run.playing && app.run.on; }
        if (ride.line.id === 'help') story.back.push(parts.filter((v) => v > 0).length);
        if (ride.line.id === 'yours') story.whole = [parts.every((v) => Math.abs(v - 1) < 0.01), app.run.playing].join();
        said.add(ride.line?.id); words.add(ride.car.told);  read[ride.car.told] = (read[ride.car.told] ?? 0) + dt;
        const d = app.rig.position.distanceTo(at);
        if (app.panel.visible) out.menu = true;
        if (app.run.on) app.run.step(dt); else if (app.inside.on) app.inside.update(dt);
      // The lights in the handrail go along with the collision, the diagram and the physics run.
      const { uWave, uSwell } = ride.car.body.material.uniforms;
      const rail = app.inside.immerse.on ? (app.inside.quanta.t > 2.55 ? 'light' : app.inside.quanta.t > 1.95 ? 'higgs' : 'muons') : app.run.playing ? 'run' : ride.line.event === 0 && ride.t > ride.line.read ? 'crash' : '';
      if (rail) {
        const l = ((out.rail ??= {})[rail] ??= { low: 9, high: 0, wave: 0 });
        l.low = Math.min(l.low, uSwell.value); l.high = Math.max(l.high, uSwell.value); l.wave = Math.max(l.wave, uWave.value.y);
      }
        const now = app.inside.immerse.on ? size : app.world.matrix.elements[0];
        if (now > size) { rate = Math.max(rate, Math.log(now / size) / dt); size = now; still = app.events[app.eventIndex].view; }
        if (dark < 0.9 && veil.material.opacity < 0.9) { fast = Math.max(fast, d / dt); turned += Math.abs(app.rig.rotation.y - yaw); } else if (d > 0.1) jumps++;
        if (app.inside.immerse.on) inside += dt;
        if (app.run.playing) ran += dt;
        if (app.showEvent && !app.run.on && !app.inside.immerse.on) events.add(app.eventIndex);
        if (ride.line?.id === 'onion') open = app.cut;
        if (ride.line?.id === 'yours') app.run.time = 300; // to know this run by
      }
      Object.assign(out, { said: said.size, events: [...events].join(), fast, turned, inside, ran, open, jumps, words: words.size, hasty: Object.entries(read).filter(([s, t]) => t < 0.33 * s.split(' ').length + 0.5).map(([s]) => s).join(), size, rate, clicks, fades: shifts.length > 40 && shifts.every(([a, b], i) => a === 0 && b <= 1) && shifts.filter(([, b]) => b === 1).length > shifts.length - 4, arrow: arrow.length > 60 && arrow[0] > 3 && arrow.at(-1) < 0.4 && arrow.every((d, i) => !i || d <= arrow[i - 1] + 1e-6), zoomed: still?.event?.title ?? still?.constructor.name, t: ride.t });
      // Then it is theirs. The menu waits for the controllers.
      ride.step = step;
      await t.frames(3);
      out.loud = app.music.part;
      out.stays = ride.car.visible && !ride.car.sign.visible && Math.abs(eye().y - 3.1) < 0.02 && Math.abs(eye().x - 5) < 0.1;
      const { time } = app.run;
      out.goes = [app.run.on, app.run.playing, time >= 300 && time < 310, app.run.chart.visible, app.showEvent].join();
      out.theirs = k.guest && !ride.on && !app.inside.immerse.on && app.showLabels && app.scaleName === 'life' && app.world.matrix.elements[0] === 1 && app.studio.floor.scale.x === 1 && !app.panel.visible;
      ride.appear(5);
      out.light = !veil.visible;
      right.position.set(0.2, 1.0, -0.2); await t.frames(4); right.position.set(0.2, 1.3, -0.2); await t.frames(4);
      out.menu2 = app.panel.visible && !ride.car.visible && app.rig.position.y === 0;
      await t.tap('right', 'a-button');
      out.press = app.run.on && !app.run.playing && app.run.chart.visible;
      app.run.end(); out.press &&= app.showEvent && !app.run.chart.visible;
      // Left alone for a while, it starts over; and for the next head, who is one more.
      k.lies = false; k.idle = 1e3; k.still = 0; await t.frames(3); const early = !k.guest;
      k.still = 12; k.idle = 75; await t.frames(3); out.asked = [k.guest, k.asking].join('|');
      k.idle = 1e3; await t.frames(3); out.asked += `|${k.guest}`; // for as long as 20 s
      k.still = 1e3; await t.frames(3); k.still = 0;
      out.again = !early && ride.t < 2 && ride.on && came === 0 && !app.panel.visible;
      app.last -= 10000; await t.frames(3);
      out.next = came === 1 && ride.t < 2 && ride.on;
      return out;
    });
    check(r.seen === 'false,false,true,true,false,false' && r.alone && r.kept && !r.menu, `it does not go by itself: ${JSON.stringify(r)}`);
    near(r.child[0], 3.3, 0.02, 'the eyes of a child'); near(r.child[1], 2.2, 0.02, 'the platform under its feet');
    check(r.said === lines.length && r.events === '0,2' && r.open === 90 && r.inside > 15 && r.ran > 20 && r.jumps >= 1 && r.words > lines.length && !r.hasty && r.clicks >= r.words - 2 && r.fades && r.arrow && r.aside && r.along && r.soft, `something is missing: ${JSON.stringify(r)}`);
    check(r.fast > 0.5 && r.fast < 1.4 && r.turned === 0 && r.size > 20 && r.rate < 0.9, `no comfortable ride: ${JSON.stringify(r)}`);
    const { home, caught, least, back, quiet, whole, music } = r.story;
    check(home === 'false,true,2,Two Photons,true,true' && caught === 'ecal' && least === 0 && quiet && whole === 'true,true', `the story: ${JSON.stringify(r.story)}`);
    check(back[0] === 0 && back.at(-1) === 9 && new Set(back).size === 10 && back.every((n, i) => !i || n >= back[i - 1]), `it does not come back part by part: ${JSON.stringify(r.story)}`);
    check(music.length > 4 && Math.max(...music) <= 1 && r.loud === 1, `the music: ${music}, then ${r.loud}`);
    const { muons, higgs, light, run: going, crash } = r.rail;
    check(crash.wave > 0.8 && light.wave > 0.8 && muons.wave === 0 && muons.high < 0.5 && higgs.high > 0.8 && going.high > 0.7 && going.low < 0.45 && going.wave > 0.8, `the lights in the rail: ${JSON.stringify(r.rail)}`);
    check(r.theirs && r.goes === 'true,true,true,true,true' && r.stays && r.light && r.menu2 && r.press && r.asked === 'true|Still there? Press any button to continue.|true' && r.again && r.next, `it is not theirs, or does not start over: ${JSON.stringify(r)}`);
    await page.evaluate(() => app.exit());
    await page.waitForFunction(() => !app.renderer.xr.isPresenting);
    // The page then gives it to whoever looks at that, and nothing of the headset's is left behind.
    await page.waitForFunction(() => app.kiosk.phase === 'ride' && app.ride.on && app.ride.flat);
    const left = await page.evaluate(() => [(app.ride.end(), app.ride.on), app.ride.car.visible, app.inside.immerse.veil.visible, app.studio.floor.scale.x, app.inside.quanta.rate].join());
    check(left === 'false,false,false,1,1', `left behind: ${left}`);
    clean(page);
  },

  async 'the ride on a screen: a computer and a phone, from the first caption to the physics run'() {
    const lines = JSON.parse(readFileSync(new URL('../src/vr/ride.json', import.meta.url)));
    await Promise.all([false, true].map(async (phone) => {
      const page = await open({ headset: false, phone, query: '?nolens&ride', motion: 'no-preference' });
      await page.waitForFunction(() => app.ride?.on && app.ride.scene);
      const r = await page.evaluate(async () => {
        const { ride, camera } = app;
        const $ = (q) => document.querySelector(q);
        const seen = (q) => { const c = getComputedStyle($(q)); return !$(q).closest('[hidden]') && c.display !== 'none' && $(q).getBoundingClientRect().width > 0; };
        const phone_ = innerWidth < innerHeight;
        const out = { shows: ['#d-text', '#drive', '#music', '.event', '.cut', '#open', '#explore', '#run'].map(seen).join() };
        out.sits = camera.parent === null && !app.orbit.enabled && Math.abs(camera.position.y - ride.scene.at[1] * ride.seat.far(0.72, 1.2)) < 0.02;
        // All of it, at once. The picture is where the ride is, and the words on the page are the ones of the moment.
        const step = ride.step.bind(ride); ride.step = () => {};
        const said = new Set(); const words = new Set(); const events = new Set(); let [inside, ran, jump, size, ticks, cut] = [0, 0, 0, 1, 0, 0]; let wide = true;
        app.music.foley = { ...app.music.foley, tick: () => { ticks++; }, thud() {}, strain() {}, place() {}, move() {}, hum() {}, out: app.music.foley?.out };
        const veil = $('#d-dark');
        while (!ride.over) {
          const at = camera.position.clone(); const dark = Number(veil.style.opacity);
          step(1 / 10);
          if (ride.over) break;
          if (ride.car.visible) out.platform = true;
          said.add(ride.line.id); const text = $('#d-text').textContent; const fresh = !words.has(text); words.add(text);
          if (dark < 0.9 && Number(veil.style.opacity) < 0.9) jump = Math.max(jump, camera.position.distanceTo(at) * 10);
          if (fresh) { const box = $('#d-text').getBoundingClientRect(); wide &&= box.left >= 0 && box.right <= innerWidth && box.bottom < $('#drive').getBoundingClientRect().top && box.top > innerHeight * 0.4; }
          if (app.inside.immerse.on) inside += 1 / 10; else size = Math.max(size, app.world.matrix.elements[0]);
          if (app.run.playing) ran += 1 / 10;
          if (app.showEvent && !app.run.on && !app.inside.immerse.on) events.add(app.eventIndex);
          if (ride.line.id === 'onion') cut = app.cut;
          // At the collision there is nothing in front of it, the detector is dark, and it is in the middle of what is free.
          if (ride.line.id === 'watch' && ride.t > ride.line.read + 1 && !out.crash) {
            const at = camera.position.clone().set(0, 0, 0).project(camera);
            out.crash = [$('#d-text').style.opacity, Math.max(...ride.lit) < 0.2, Math.abs(at.x) < 0.02, Math.abs((0.5 - at.y / 2) - (phone_ ? 0.56 : 0.47)) < 0.04].join();
          }
          if (ride.line.id === 'yours') app.run.time = 300;
        }
        Object.assign(out, { said: said.size, words: words.size, events: [...events].join(), inside, ran, jump, size, ticks, cut, wide, last: $('#d-text').textContent });
        ride.step = step;
        await t.turns(3);
        // Then it is the page as usual, with the run, which goes on.
        out.after = [ride.on, app.run.on, app.run.playing, app.run.time >= 300, app.orbit.enabled, camera.parent === app.rig, app.rig.position.length(), app.world.matrix.elements[0], app.showLabels, document.body.classList.contains('riding'), seen('#run'), seen('.cut'), app.options.isOpen === innerWidth > 1000].join();
        ride.appear(5); out.light = veil.hidden;
        app.run.end();
        return out;
      });
      check(r.shows === 'true,true,true,false,false,false,false,false' && r.sits, `not as it should begin: ${JSON.stringify(r)}`);
      check(r.said === lines.length && r.words > lines.length && r.events === '0,2' && r.inside > 15 && r.ran > 20 && r.size > 20 && r.ticks >= r.words - 2 && r.cut === 90 && r.wide && !r.platform && !/controllers/.test(r.last), `something is missing: ${JSON.stringify(r)}`);
      check(r.crash === '0,true,true,true', `the collision is not to be seen: ${r.crash}`);
      check(r.jump > 0.3 && r.jump < 3, `no even way: ${r.jump}`);
      check(r.after === 'false,true,true,true,true,true,0,1,true,false,true,true,true' && r.light, `not the page afterwards: ${JSON.stringify(r)}`);
      clean(page);
    }));
  },

  async 'the ride on a screen: looking around, its buttons and keys, and the way out'() {
    const page = await open({ headset: false, query: '?nolens' });
    await page.keyboard.press('o');
    await page.evaluate(() => { app.setCut(45); app.toggleGroup(2); });
    await page.click('#board');
    await page.waitForFunction(() => app.ride?.on && app.ride.scene && !app.options.isOpen);
    const now = () => page.evaluate(() => ({ i: app.ride.index, t: app.ride.t, paused: app.ride.paused, yaw: app.headYaw(), on: app.ride.on, cut: app.cut, event: app.eventIndex, all: app.shown.every(Boolean) }));
    check((await now()).all, 'a part is missing');
    await page.keyboard.press('Space');
    const a = await now(); await page.waitForTimeout(300); const b = await now();
    check(a.paused && a.t === b.t, `it does not stand still: ${JSON.stringify([a, b])}`);
    const turned = () => page.evaluate(() => app.camera.getWorldDirection(app.head.clone()).toArray());
    const before = await turned();
    await page.mouse.move(600, 300); await page.mouse.down(); await page.mouse.move(800, 300, { steps: 4 }); await page.evaluate(() => t.turns(3));
    const along = await turned(); const held = await now();
    await page.mouse.up();
    check(held.yaw > 0.15 && Math.hypot(...along.map((v, i) => v - before[i])) > 0.1, `no look around: ${JSON.stringify([held, before, along])}`);
    await page.evaluate(async () => { app.ride.seat.free = 9; for (let i = 0; i < 200; i++) app.ride.step(0.05); });
    check(Math.abs((await now()).yaw) < 0.01, 'it does not turn back');
    // To another line, with what has happened before it.
    for (let i = 0; i < 5; i++) await page.click('#d-next');
    const onion = await now(); check(onion.i === 5 && onion.cut === 90 && onion.paused, JSON.stringify(onion));
    await page.keyboard.press('ArrowLeft'); const open_ = await now(); check(open_.i === 4 && open_.cut === 0, JSON.stringify(open_));
    await page.evaluate(() => document.querySelectorAll('#d-line button')[15].click());
    const small = await page.evaluate(() => [app.ride.line.id, app.inside.immerse.on, app.world.matrix.elements[0]].join()); check(small === 'shrink,true,1', small);
    await page.evaluate(() => document.querySelectorAll('#d-line button')[13].click());
    const crash = await page.evaluate(() => [app.ride.line.id, app.inside.immerse.on, app.eventIndex, app.cut, app.showEvent].join()); check(crash === 'another,false,2,90,true', crash);
    await page.keyboard.press('o'); await page.keyboard.press('p');
    check(await page.evaluate(() => !app.options.isOpen), 'the options came');
    // The physics run that it shows has the same key. It must not stop with the ride, or it would stay stopped.
    await page.evaluate(() => [...document.querySelectorAll('#d-line button')].at(-4).click()); await page.evaluate(() => document.activeElement.blur());
    const run = () => page.evaluate(() => [app.run.on, app.run.playing, app.ride.paused].join());
    const one = await run(); await page.keyboard.press('Space'); const two = await run();
    check(one === 'true,true,true' && two === 'true,true,false', `Space: ${one} ${two}`);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !app.ride.on && app.run.playing && app.cut === 90);
    const end = await page.evaluate(() => [app.studio.floor.position.y, app.camera.fov, app.inside.on, document.getElementById('ride').hidden].join());
    check(end === '-5.98,40,false,true', end);
    clean(page);
  },

  async 'the ride on a screen goes on in the headset, and from the menu there'() {
    const page = await open({ query: '?nolens&ride' });
    await page.waitForFunction(() => app.ride?.on && app.ride.flat && app.ride.scene);
    await page.click('#vr');
    await page.waitForFunction(() => app.renderer.xr.isPresenting && app.ride.on && !app.ride.flat && app.ride.scene);
    const r = await page.evaluate(async () => {
      const { ride } = app;
      const eye = () => app.head.clone().applyMatrix4(app.rig.matrixWorld);
      const out = { now: [app.camera.parent === app.rig, app.panel.visible, document.body.classList.contains('riding'), document.getElementById('ride').hidden, eye().y.toFixed(1)].join() };
      ride.over = true;
      await t.frames(3);
      out.after = [ride.on, ride.loose, app.run.playing, app.run.chart.visible, app.panel.visible].join();
      const { right } = xrd.controllers;
      right.position.set(0.2, 1.0, -0.2); await t.frames(4); right.position.set(0.2, 1.3, -0.2); await t.frames(4);
      out.theirs = [ride.loose, app.panel.visible, app.rig.position.y].join();
      app.run.end(); app.panel.draw();
      app.panel.targets.find((b) => b.id === 'ride').run();
      await t.frames(3);
      out.again = [ride.on, ride.flat, app.panel.visible].join();
      return out;
    });
    check(r.now === 'true,false,false,true,3.3' && r.after === 'false,true,true,true,false' && r.theirs === 'false,true,0' && r.again === 'true,false,false', JSON.stringify(r));
    await page.evaluate(() => app.exit());
    await page.waitForFunction(() => !app.renderer.xr.isPresenting && app.orbit.enabled && !app.ride.on);
    clean(page);
  },

  async 'the ride in AR: a model in the room, which grows until it is all around, and the kiosk gives it, too'() {
    const page = await open({ query: '?nolens&ride', motion: 'no-preference' });
    await page.waitForFunction(() => app.ride?.on && app.ride.flat && app.ride.scene);
    await page.click('#ar');
    await page.waitForFunction(() => app.renderer.xr.isPresenting && app.ride.on && app.ride.ar);
    const r = await page.evaluate(async () => {
      const { ride } = app;
      const eye = () => app.head.clone().applyMatrix4(app.rig.matrixWorld);
      const size = () => app.world.matrix.elements[0];
      const { veil } = app.inside.immerse;
      const out = { begins: [app.studio.visible, app.scene.background === null, ride.car.visible || ride.t < 2, app.panel.visible].join() };
      const step = ride.step.bind(ride); ride.step = () => {};
      app.music.foley = { ...app.music.foley, tick() {}, thud() {}, strain() {}, place() {}, move() {}, hum() {}, out: app.music.foley?.out };
      const words = new Set(); const sizes = {}; const room = {}; let [black, away, early, grows, most, inside] = [0, 0, 0, 0, 0, 0]; const dt = 1 / 30;
      while (!ride.over) {
        const was = size();
        step(dt);
        if (ride.over) break;
        words.add(ride.car.told);
        black = Math.max(black, veil.visible ? veil.material.opacity : 0);
        if (ride.t < 3.4) early = Math.max(early, veil.visible ? veil.material.opacity : 0);
        if (ride.scene && !app.inside.immerse.on) {
          const e = eye(); away = Math.max(away, Math.abs(Math.hypot(e.x, e.z) - 2.05));
          sizes[ride.line.id] = size(); most = Math.max(most, size());
          if (ride.t > 4 && ride.scene.cut === 0 && size() > was) grows = Math.max(grows, Math.log(size() / was) / dt);
        }
        if (app.inside.immerse.on) { inside += dt; room.micro = ride.dusk.material.opacity; } else if (ride.line) room[ride.line.id] = ride.dusk.material.opacity;
        if (app.run.on) app.run.step(dt); else if (app.inside.on) app.inside.update(dt);
      }
      Object.assign(out, { black, early, away, grows, most, inside, big: sizes.big, watch: sizes.watch, dark: room.watch, light: room.crash, micro: room.micro, model: [...words].some((w) => /only a model/.test(w)) && ![...words].some((w) => /under the floor|float/.test(w)) });
      ride.step = step;
      await t.frames(3);
      // It stays as it was, with the run, until the controllers are taken. Then it is the model as usual.
      out.after = [ride.on, ride.loose, ride.car.visible, app.run.playing, app.run.chart.visible, app.panel.visible, app.cut, size().toFixed(3), Math.hypot(eye().x, eye().z).toFixed(2), ride.dusk.visible].join();
      const { right } = xrd.controllers;
      right.position.set(0.2, 1.0, -0.2); await t.frames(4); right.position.set(0.2, 1.3, -0.2); await t.frames(4);
      out.theirs = [ride.loose, ride.car.visible, ride.dusk.visible, app.panel.visible, app.cut, size().toFixed(3)].join();
      app.run.end(); app.panel.draw();
      app.panel.targets.find((b) => b.id === 'ride').run();
      await t.frames(3);
      out.again = [ride.on, ride.ar, app.panel.visible].join();
      // Half way through, for a child.
      xrd.position.y = 1.1; await t.frames(2); ride.lost = true;
      ride.go(1); await t.frames(3);
      out.child = eye().y < 0.6 && eye().y > 0.3;
      return out;
    });
    const say = JSON.stringify(r);
    check(r.begins === 'false,true,true,false' && r.model && r.inside > 15, `not the ride for a room: ${say}`);
    check(r.black > 0.5 && r.black < 0.95 && r.early === 0, `the room is gone: ${say}`);
    check(r.away < 0.01 && r.big > 0.13 && r.big < 0.15 && r.watch > 0.4 && r.watch < 0.44 && r.most > 7 && r.grows < 0.9, `not where or as large as it should be: ${say}`);
    check(r.dark > 0.65 && r.light < 0.5 && r.micro > 0.65, `the light of the room: ${say}`);
    check(r.after === 'false,true,true,true,true,false,90,0.344,2.05,true' && r.theirs === 'false,false,false,true,180,0.100' && r.again === 'true,true,false' && r.child, `afterwards: ${say}`);
    await page.evaluate(() => app.exit());
    await page.waitForFunction(() => !app.renderer.xr.isPresenting && app.orbit.enabled && !app.ride.on);
    const left = await page.evaluate(() => [app.world.matrix.elements[0], app.ride.dusk.visible, app.ride.car.visible, app.inside.immerse.veil.visible, app.studio.visible, app.studio.floor.scale.x, app.cut].join());
    check(left === '1,false,false,false,true,1,90', `left behind: ${left}`);
    // Ended in the middle, or before the controllers are taken: the page is as it was before.
    await page.evaluate(() => { app.setCut(45); app.toggleLabels(); });
    for (const where of ['early', 'gone', 'loose']) {
      await enter(page, 'ar');
      const done = await page.evaluate(async (where) => {
        app.startRide(); await t.frames(3); app.ride.go(app.ride.lines.findIndex((l) => l.id === { early: 'big', gone: 'plan', loose: 'shrink' }[where])); await t.frames(3);
        if (where === 'gone') { for (let i = 0; i < 40; i++) app.ride.step(0.1); return app.groups.filter((_, i) => app.detector.uniforms.uShow.value[i]).length; }
        if (where === 'early') return '';
        app.ride.over = true; await t.frames(3);
        // Recentered, it is the usual model with the menu; the diagram does not get in the way of that, and nor does a hand.
        const now = () => [app.ride.loose, app.ride.car.visible, app.ride.dusk.visible, app.inside.on, app.panel.visible, app.cut, app.world.matrix.elements[0].toFixed(2)].join();
        const said = [];
        app.inside.immerse.toggle(true); await t.frames(3);
        app.renderer.xr.getReferenceSpace().dispatchEvent(new Event('reset')); await t.frames(3); said.push(now());
        app.startRide(); await t.frames(2); app.ride.over = true; await t.frames(3);
        xrd.controllers.right.updateButtonValue('squeeze', 1); await t.frames(4); said.push(now()); xrd.controllers.right.updateButtonValue('squeeze', 0); await t.frames(3);
        app.startRide(); await t.frames(2); app.ride.over = true; await t.frames(3); said.push(app.ride.loose);
        return said.join(' | ');
      }, where);
      if (where === 'gone') check(done === 0, `${done} parts are there`);
      if (where === 'loose') check(done === 'false,false,false,false,true,180,0.10 | false,false,false,false,true,180,0.10 | true', `after the ride: ${done}`);
      await page.evaluate(() => app.exit());
      await page.waitForFunction(() => !app.renderer.xr.isPresenting && app.orbit.enabled);
      const page_ = await page.evaluate(() => [app.cut, app.showLabels, app.showEvent, app.run.on, app.studio.floor.scale.x, app.groups.every((_, i) => app.detector.uniforms.uShow.value[i] * app.detector.uniforms.uLit.value[i] === 1), app.music.part].join());
      check(page_ === '45,false,true,false,1,true,1', `${where}: the page is not as it was: ${page_}`);
    }
    await page.goto(page.url().replace('&ride', '&kiosk=ride'));
    await page.waitForFunction(() => document.body.dataset.ready && app.kiosk?.phase === 'ride');
    await page.click('#ar');
    await page.waitForFunction(() => app.renderer.xr.isPresenting && app.ride.on && app.ride.ar && app.kiosk.phase === 'ride');
    clean(page);
  },

  async 'the ride as a kiosk on a screen: one after the other'() {
    const page = await open({ headset: false, query: '?nolens&kiosk=ride' });
    await page.waitForFunction(() => app.ride.on && app.kiosk.phase === 'ride' && app.ride.scene);
    const r = await page.evaluate(async () => {
      const { ride, kiosk: k } = app;
      const out = { invite: document.getElementById('invite').hidden };
      ride.play(false); k.idle = 31; await t.turns(3); out.goes = !ride.paused;
      ride.over = true; await t.turns(3);
      out.run = [k.phase, k.guest, app.run.playing].join();
      k.t = 1e3; await t.turns(3); out.ask = [k.phase, app.run.on, app.options.isOpen, k.asking].join('|');
      k.t = 1e3; await t.turns(3); out.again = [k.phase, ride.on, ride.t < 2].join();
      ride.over = true; await t.turns(3);
      dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await t.turns(2);
      return out;
    }).catch((e) => ({ error: e.message }));
    check(r.invite && r.goes && r.run === 'run,false,true' && /^ask\|false\|false\|Use the mouse/.test(r.ask) && r.again === 'ride,true,true', JSON.stringify(r));
    await page.mouse.click(500, 300);
    check(await page.evaluate(() => app.kiosk.guest && app.run.playing), 'the visitor does not get the run');
    clean(page);
  },

  async 'the ride ended by the system before the controllers are picked up leaves the page as it was'() {
    const page = await open({ query: '?nolens&kiosk=ride' });
    for (const at of ['before', 'after']) { // a click before the kiosk has seen the end, and one later
      await page.click('#vr');
      await page.waitForFunction(() => app.ride.on && app.kiosk.phase === 'ride');
      const r = await page.evaluate(async (at) => {
        const k = app.kiosk;
        k.free();
        const loose = k.loose;
        app.exit();
        while (app.renderer.xr.isPresenting || !app.orbit.enabled) await new Promise((ok) => { setTimeout(ok, 0); });
        const click = () => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        if (at === 'before') click();
        for (let i = 0; i < 300 && !(k.phase === 'ride' && app.ride.on && app.ride.flat); i++) await new Promise((ok) => { setTimeout(ok, 10); });
        const now = [k.loose, app.ride.on].join();
        if (at === 'after') click();
        app.ride.end();
        return { loose, now, rig: [...app.rig.position.toArray(), app.rig.rotation.y].join() };
      }, at);
      check(r.loose && r.now === 'false,true' && r.rig === '0,0,0,0', `${at}: ${JSON.stringify(r)}`);
    }
    clean(page);
  },

  async 'the signs for AR and VR say what they are, and whether they can be used'() {
    for (const headset of [true, false]) {
      const page = await open({ headset });
      for (const id of ['ar', 'vr']) {
        await page.hover(`#${id}`);
        const r = await page.evaluate((id) => { const b = document.getElementById(id); const l = document.getElementById('mode'); return [l.textContent, b.getAttribute('aria-label'), b.classList.contains('off'), getComputedStyle(b.querySelector('.slash')).display !== 'none', l.getBoundingClientRect().right < innerWidth].join(); }, id);
        const name = `${id.toUpperCase()} mode${headset ? '' : ' (unavailable)'}`;
        check(r === `${name},${name},${!headset},${!headset},true`, r);
      }
      await page.mouse.move(600, 400);
      check(await page.evaluate(() => !document.getElementById('mode').textContent), 'the label stays');
      // Only these signs are ever dim: what a button shows when it is off is as bright as the rest.
      const dim = await page.evaluate(() => [...document.querySelectorAll('.off')].filter((e) => getComputedStyle(e).opacity !== '1').map((e) => e.id || e.closest('[id]').id).join());
      check(dim === (headset ? '' : 'ar,vr'), `dim: ${dim}`);
      clean(page);
    }
  },

  async 'a browser that does not say whether it has VR still shows the page, and the signs when it does'() {
    const page = await open({ headset: false, route: (p) => p.addInitScript(() => {
      const asked = new Promise((ok) => { window.answer = ok; });
      Object.defineProperty(navigator, 'xr', { value: { isSessionSupported: () => asked, addEventListener() {} } });
    }) });
    const signs = () => page.evaluate(() => ['vr', 'ar'].map((id) => { const b = document.getElementById(id); return !b.hidden && !b.classList.contains('off'); }).join());
    check(await page.evaluate(() => document.body.dataset.ready === 'true' && app.events.length === 10) && await signs() === 'false,false', `no page, or signs too early: ${await signs()}`);
    await page.evaluate(() => answer(true));
    await page.waitForFunction(() => !document.getElementById('ar').hidden);
    check(await signs() === 'true,true', `the signs: ${await signs()}`);
    clean(page);
  },

  async 'passthrough opens at table scale with nothing behind it'() {
    const page = await open();
    await enter(page, 'ar');
    const r = await page.evaluate(() => ({ bg: app.scene.background, alpha: app.renderer.getClearAlpha(), marks: app.studio.visible, haze: app.light.uHaze.value, s: app.scaleName, w: t.world(), e: t.eye() }));
    check(r.bg === null && r.alpha === 0 && !r.marks && r.haze === 0, 'something covers the room');
    check(r.s === 'table' && Math.abs(r.w.s - 0.1) < 1e-6, JSON.stringify(r.w));
    // The upper half is off, and the cut is a foot under the eyes of whoever stands or sits there.
    const low = await page.evaluate(async () => {
      const out = [[app.cut, t.eye().y - t.world().y, app.panel.targets.some((b) => b.id === 'cut180')]];
      xrd.position.set(0.3, 1.15, 0.2); await t.frames();
      app.place(app.scaleName); await t.frames();
      const { x, y, z } = t.world(); const e = t.eye();
      out.push([app.cut, e.y - y, Math.hypot(e.x - x, e.z - z)]);
      return out;
    });
    check(low.every((v) => v[0] === 180 && Math.abs(v[1] - 0.305) < 0.01) && low[0][2] && low[1][2] > 0.7 && low[1][2] < 0.87, JSON.stringify(low));
    // The menu hangs over the cut, handle and all, and past the end of the model.
    const menu = await page.evaluate(() => {
      const { panel, world } = app;
      const v = panel.position.clone();
      const at = (x, y) => v.set(x, y, 0).applyMatrix4(panel.matrixWorld).clone();
      const low = Math.min(at(-0.28, -0.4).y, at(0.28, -0.4).y) - world.matrix.elements[13];
      const across = [at(-0.28, 0), at(0.28, 0)].map((q) => Math.abs(q.applyMatrix4(world.matrix.clone().invert()).z));
      const words = panel.targets.map((b) => b.id);
      return { low, across, words };
    });
    check(menu.low > 0 && Math.max(...menu.across) > 6 && menu.words.includes('home'), JSON.stringify(menu));
    if (shots) await page.screenshot({ path: `${shots}/room.png` });
    // Life size belongs to the hall: it would run through the walls here.
    const life = await page.evaluate(async () => { app.place('life'); await t.frames(); return { s: app.scaleName, offered: app.panel.targets.some((b) => b.id === 'life'), table: app.panel.targets.some((b) => b.id === 'table') }; });
    check(life.s === 'table' && !life.offered && life.table, JSON.stringify(life));
    await page.evaluate(async () => { app.exit(); while (app.renderer.xr.isPresenting) await new Promise((r) => setTimeout(r, 20)); });
    check(await page.evaluate(() => app.cut) === 90, 'the page did not get its own cutaway back');
    await enter(page);
    check(await page.evaluate(() => app.cut === 90 && app.scaleName === 'life' && app.panel.targets.some((b) => b.id === 'life')), 'life size did not come back in the hall');
    clean(page);
  },

  async 'the collision waits until one has looked around in the headset'() {
    for (const [id, motion] of [['vr', 'no-preference'], ['ar', 'reduce']]) {
      const page = await open({ motion });
      await page.evaluate(() => { app.collide = () => { app.met = (app.met ?? 0) + 1; }; });
      if (motion !== 'reduce') await page.waitForFunction(() => !app.opening, null, { timeout: 45000 });
      await page.evaluate(() => { app.met = 0; });
      await enter(page, id);
      const r = await page.evaluate(() => {
        app.renderer.setAnimationLoop(null);
        const { view } = app.events[app.eventIndex];
        const out = { start: view.t, early: app.met };
        const step = (until) => { let s = 0; while (!app.met && s < until) { if (view.update(0.02)) app.collide(); s += 0.02; } return s; };
        app.showCurrent(2.5); // from its first moment, however many frames this machine has drawn
        out.dark = app.light.uFront.value < 0;
        out.wait = step(9);
        app.met = 0;
        app.stepEvent(1); // the next one comes at once
        out.next = app.events[app.eventIndex].view.t;
        return out;
      });
      check(r.start < -1 && r.start >= -2.5 && r.early === 0 && r.dark, `${id}: ${JSON.stringify(r)}`);
      near(r.wait, 2.5, 0.05, `${id}: the wait`);
      check(r.next >= -0.6, `${id}: next ${r.next}`);
      clean(page);
    }
  },

  async 'ten sessions in a row leak nothing and restore the page'() {
    const page = await open();
    const before = await page.evaluate(() => ({ ...app.renderer.info.memory, cam: app.camera.position.toArray() }));
    let steady;
    for (let i = 0; i < 10; i++) {
      await enter(page, i % 2 ? 'ar' : 'vr');
      if (i % 3 === 0) await page.evaluate(async () => { t.aim('right', 'exit'); await t.frames(); xrd.controllers.right.updateButtonValue('trigger', 1); });
      else await page.evaluate(() => app.exit());
      await page.waitForFunction(() => !app.renderer.xr.isPresenting);
      await page.evaluate(() => { xrd.controllers.right.updateButtonValue('trigger', 0); });
      const m = await page.evaluate(() => ({ ...app.renderer.info.memory }));
      if (i === 1) steady = m;
      if (i > 1) check(m.geometries === steady.geometries && m.textures === steady.textures, `leak: ${JSON.stringify([steady, m])}`);
    }
    const after = await page.evaluate(() => ({ cam: app.camera.position.toArray(), orbit: app.orbit.enabled, panel: app.panel.visible, bg: !!app.scene.background, text: document.getElementById('session').textContent }));
    after.cam.forEach((v, i) => near(v, before.cam[i], 0.05, 'page camera'));
    check(after.orbit && !after.panel && after.bg, JSON.stringify(after));
    clean(page);
  },

  async 'after a session the page has its own angle of view and size again'() {
    const page = await open();
    await page.evaluate(() => { delete app.resize; app.resize(); }); // the page's own, not the one for tests
    const look = () => page.evaluate(() => { const { camera: c, renderer, plate, pace } = app; const { width, height } = renderer.domElement; return { fov: c.fov, aspect: c.aspect, m: 1 / c.projectionMatrix.elements[5], lens: plate.size.join() === [width, height].map((x) => Math.round(x * pace.now.size)).join(), size: `${width},${height}`, want: `${Math.floor(innerWidth * Math.min(devicePixelRatio, 2))},${Math.floor(innerHeight * Math.min(devicePixelRatio, 2))}` }; });
    const leave = async () => { await page.evaluate(() => app.exit()); await page.waitForFunction(() => !app.renderer.xr.isPresenting && app.orbit.enabled); return look(); };
    const whole = (r, fov, aspect, what) => { near(r.fov, fov, 1e-6, `${what}: angle`); near(r.aspect, aspect, 1e-6, `${what}: aspect`); near(r.m, Math.tan((fov * Math.PI) / 360), 1e-6, `${what}: projection`); check(r.size === r.want && r.lens, `${what}: ${JSON.stringify(r)}`); };
    await enter(page);
    whole(await leave(), 40, 1.6, 'after a session');
    await enter(page);
    await page.setViewportSize({ width: 400, height: 640 });
    whole(await leave(), 50, 0.625, 'turned meanwhile');
    clean(page);
  },

  async 'survives the system menu and headset removal'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      const L = xrd.controllers.left;
      L.updateAxes('thumbstick', 0, -1); await t.frames(2);
      xrd.updateVisibilityState('visible-blurred');
      await new Promise((r) => setTimeout(r, 300));
      const a = app.rig.position.clone();
      await new Promise((r) => setTimeout(r, 600));
      const still = app.rig.position.distanceTo(a);
      L.updateAxes('thumbstick', 0, 0);
      xrd.updateVisibilityState('visible');
      await t.frames();
      return { still, moved: app.rig.position.distanceTo(a), on: app.renderer.xr.isPresenting };
    });
    check(r.still === 0, 'moved behind the system menu');
    check(r.on && r.moved < 0.2, JSON.stringify(r));
    clean(page);
  },

  async 'a refused session says so and can be retried'() {
    const page = await open();
    await page.evaluate(() => {
      const real = navigator.xr.requestSession.bind(navigator.xr);
      navigator.xr.requestSession = () => { navigator.xr.requestSession = real; return Promise.reject(new DOMException('refused', 'NotAllowedError')); };
    });
    await page.click('#vr');
    await page.waitForFunction(() => document.getElementById('error').textContent.includes('could not start'));
    await enter(page);
    check(await page.evaluate(() => !document.getElementById('error').textContent), 'old error still shown');
  },

  async 'a lost graphics context ends the session with a message, and the page starts again'() {
    const page = await open();
    await enter(page);
    // The message is there for three seconds only, which a slow machine can miss: the page notes it as it goes.
    await page.evaluate(() => {
      window.before = true;
      addEventListener('pagehide', () => { sessionStorage.setItem('said', `${document.getElementById('error').textContent} ${!!app.renderer.xr.getSession()}`); });
      app.renderer.getContext().getExtension('WEBGL_lose_context').loseContext();
    });
    await page.waitForFunction(() => !window.before && document.body.dataset.ready, null, { timeout: 60000 });
    const said = await page.evaluate(() => sessionStorage.getItem('said'));
    check(/Reload.* false$/.test(said), `before it started again: ${said}`);
    // Not for ever: a second time within a minute it waits for someone.
    await page.evaluate(() => { window.before = true; app.renderer.getContext().getExtension('WEBGL_lose_context').loseContext(); });
    await page.waitForTimeout(3600);
    check(await page.evaluate(() => window.before && document.getElementById('error').textContent.includes('Reload')), 'it would reload for ever');
  },

  async 'one mistake in a frame does not stop the page'() {
    const page = await open({ query: '?' });
    const { trip, good, logged } = mistakes(page);
    good(await trip('step'), 'in a step'); logged(1, 'in a step');
    // In the middle of a drawing, with half of it done over the copy of the detector.
    await page.waitForFunction(() => { app.awake = 1; return app.plate.using; });
    good(await trip('draw'), 'in a drawing'); logged(1, 'in a drawing');
    // Three in a row, each the same: said once, and the tour is over.
    await page.evaluate(() => app.tour.start());
    good(await trip('step', 3), 'three in a row'); logged(1, 'three in a row');
    check(await page.evaluate(() => !app.tour.on), 'the tour goes on');
    clean(page);
  },

  async 'one mistake in a frame does not stop a session, and many end it'() {
    const page = await open();
    const { trip, good, logged } = mistakes(page);
    for (const id of ['vr', 'ar']) {
      await enter(page, id);
      for (const where of ['step', 'draw']) { good(await trip(where), `${id}, ${where}`); logged(1, `${id}, ${where}`); }
      // While the shadows are drawn, for which the headset's own way of drawing is off.
      const shadow = await page.evaluate(async () => {
        const { renderer, shadow } = app; const { render } = renderer;
        const { update } = shadow;
        delete shadow.update;
        let left = 1;
        renderer.render = function (...a) { if (a[0] === shadow.scene && left-- > 0) throw new Error(`trip ${Math.random()}`); return render.apply(this, a); };
        shadow.stale = true; await t.frames(5);
        renderer.render = render; shadow.update = update;
        return [left, renderer.xr.enabled, app.failed].join();
      });
      check(shadow === '0,true,0', `${id}, shadows: ${shadow}`); logged(1, `${id}, shadows`);
      if (id === 'vr') { await page.evaluate(() => app.exit()); await page.waitForFunction(() => !app.renderer.xr.isPresenting && app.orbit.enabled); }
    }
    const over = await page.evaluate(async () => {
      const { update } = app.labels;
      app.labels.update = () => { throw new Error('trip for good'); };
      for (let i = 0; i < 1500 && app.renderer.xr.isPresenting; i++) await new Promise((ok) => { setTimeout(ok, 10); });
      app.labels.update = update;
      return [app.renderer.xr.isPresenting, document.getElementById('error').textContent].join();
    });
    check(over === 'false,Something went wrong. Reload the page to continue.', over); logged(1, 'for good');
    good({ ...await trip('step', 0), error: '' }, 'the page afterwards');
    clean(page);
  },

  async 'a kiosk that keeps failing starts its show over, and then loads itself again'() {
    const page = await open({ headset: false, query: '?nolens&kiosk' });
    await page.evaluate(() => { window.before = true; app.kiosk.go('ask'); app.labels.update = () => { throw new Error('trip'); }; });
    await page.waitForFunction(() => app.kiosk.phase === 'tour' && app.tour.on);
    await page.waitForFunction(() => !window.before && document.body.dataset.ready, null, { timeout: 60000 });
    check(page.errors.length === 1 && /trip/.test(page.errors[0]), page.errors.join());
  },

  async 'the page says what is wrong when it cannot start, and does without what it can miss'() {
    // Fonts that are blocked are no reason to show nothing.
    const plain = await open({ headset: false, route: (p) => p.route(/\.woff2?$/, (r) => r.abort()) });
    check(await plain.evaluate(() => app.events.length === 10 && !document.body.dataset.error), 'no page without the fonts');
    await plain.context().close();
    const said = async (route, init) => {
      const context = await here.getStore().browser.newContext();
      const page = await context.newPage();
      if (init) await page.addInitScript(init);
      if (route) await page.route(...route);
      await page.goto(`${URL_}?nolens`, { timeout: 60000 });
      await page.waitForFunction(() => document.body.dataset.error, null, { timeout: 30000 });
      const r = await page.evaluate(() => [document.getElementById('error').textContent, document.getElementById('status').textContent]);
      await context.close();
      return r;
    };
    const [gl, js] = await Promise.all([
      said(null, () => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return /webgl/.test(kind) ? null : get.call(this, kind, ...a); }; }),
      said([/assets\/.*\.js$/, (r) => r.abort()]),
    ]);
    check(/cannot draw in 3D/.test(gl[0]) && !gl[1], `without WebGL: ${gl}`);
    check(/could not start/.test(js[0]) && !js[1], `without the script: ${js}`);
  },

  async 'Safari on a Mac: a pinch on the trackpad comes closer'() {
    const page = await open({ headset: false });
    const [a, b, c] = await page.evaluate(() => {
      const gl = document.getElementById('gl');
      const say = (type, scale) => gl.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale }));
      const far = () => app.orbit.getDistance();
      const out = [far()];
      say('gesturestart', 1); for (const s of [1.1, 1.3, 1.5]) say('gesturechange', s); out.push(far());
      say('gesturestart', 1); for (const s of [0.9, 0.75]) say('gesturechange', s); out.push(far());
      return out;
    });
    near(a / b, 1.5, 0.02, 'closer'); near(c / b, 1 / 0.75, 0.02, 'and farther');
    clean(page);
  },

  async 'a phone that offers VR for a cardboard box does not get it, a headset with Android does'() {
    const r = await Promise.all([['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', ['Mobile']],
      ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', ['XR']],
      ['Mozilla/5.0 (Linux; Android 10; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/40.0 Chrome/143.0.0.0 Mobile VR Safari/537.36', []]].map(async ([agent, is]) => {
      const page = await open({ agent: [agent, is] });
      const off = await page.evaluate(() => document.getElementById('vr').classList.contains('off'));
      await page.context().close();
      return off;
    }));
    check(r.join() === 'true,false,false', `no VR: ${r}`);
  },

  async 'a kiosk goes to the home screen as a kiosk'() {
    for (const [q, start] of [['?nolens&kiosk', './?kiosk'], ['?nolens&kiosk=ride,quiet', './?kiosk=ride']]) {
      const page = await open({ headset: false, query: q });
      const m = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
      check(m.start_url === start && m.id === start && m.icons.length === 4, JSON.stringify(m));
      await page.context().close();
    }
  },

  async 'bad and missing event files are reported, good ones load'() {
    const page = await open({ route: (p) => p.route('**/event_0001.json', (r) => r.abort()) });
    check(await page.evaluate(() => app.events.length === 9 && document.body.dataset.ready === 'true'), 'one missing sample stopped the page');
    const file = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
    await page.setInputFiles('#file', [file('broken.json', '{'), file('other.json', '{"a":1}'), file('run.root', 'root')]);
    await page.waitForFunction(() => /broken.json: not valid JSON.*other.json: Not an event.*run.root: ROOT files have to be converted/.test(document.getElementById('bad').textContent));
    check(await page.evaluate(() => app.events.length === 9), 'bad files replaced the events');
    // The words are beside the button for files, and gone with the sheet.
    check(await page.evaluate(() => { const shown = app.options.isOpen && !document.getElementById('error').textContent && document.getElementById('examples').hidden; app.options.toggle(false); return shown && !document.getElementById('bad').textContent; }), 'where the error is');
    const example = await page.evaluate(async () => (await fetch(document.querySelector('.about a[download]').href)).json());
    check(example.tracks.length && example.calo_hits.length, 'no example event');
    const messy = { event_number: 7, tracks: [{ points: [[0, 0, 0]] }, null, { points: [[0, 0, 0], [0, 'x', 0], [0, 900, 0]], charge: 1 }, { points: [[0, 0, 0], [0, 0, 0], [0, 0, 0]] }], calo_hits: [{ position: [0, 2000, 0], energy_gev: 1 }, { position: null }, { position: [1, 2, 3], energy_gev: -1 }] };
    await page.setInputFiles('#file', [file('messy.json', JSON.stringify(messy)), file('empty.json', '{"tracks":[]}')]);
    await page.waitForFunction(() => app.eventName === 'messy.json');
    const r = await page.evaluate(() => ({ t: app.event.tracks, h: app.event.hits.length, n: app.events.length, bad: app.events[0].view.children.some((m) => Object.values(m.geometry.attributes).some((a) => a.array.some(Number.isNaN))) }));
    check(r.h === 1 && r.n === 2 && !r.bad, JSON.stringify(r));
    // There is a way back to the examples, and files can be dropped on the page, too.
    const back = await page.evaluate(async (text) => {
      const shown = () => app.world.children.filter((v) => v.visible && v.event).length;
      const button = document.getElementById('examples');
      const out = [button.hidden, shown()];
      app.options.toggle(true);
      button.focus();
      button.click();
      out.push(app.events.length, app.eventName, button.hidden, shown(), document.activeElement.id);
      app.options.toggle(false);
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([text], 'dropped.json'));
      app.tour.start();
      const over = new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true });
      document.getElementById('gl').dispatchEvent(over);
      document.getElementById('gl').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
      for (let i = 0; i < 200 && app.eventName !== 'dropped.json'; i++) await new Promise((ok) => { setTimeout(ok, 10); });
      return [...out, over.defaultPrevented, app.eventName, app.events.length, app.tour.on, shown()].join();
    }, JSON.stringify(messy));
    check(back === 'false,1,9,example,true,1,replay,true,dropped.json,1,false,1', `back, and dropped: ${back}`);
    await enter(page);
  },

  async 'an event file with odd values shows what is good in it, and loses nothing'() {
    const page = await open({ headset: false });
    const load = (o) => page.setInputFiles('#file', { name: 'odd.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(o)) });
    const track = { charge: 1, points: [[0, 0, 0], [100, 100, 100], [500, 500, 400]] };
    await load({
      process: 'constructor', tracks: [track],
      calo_hits: [{ position: [2000, 0, 0], energy_gev: '12.5' }, { position: [2000, 0, 0], energy_gev: 2 }, { position: [2000, 0, 0], energy_gev: true }],
      unseen: [{ vertex: [0, 0, 0], end_vertex: [0, 1e15, 0] }, { vertex: [0, 0, 0], end_vertex: [0, 0, 1e300] }, { vertex: [0, 0, 0], end_vertex: [0, 1000, 0] }],
    });
    await page.waitForFunction(() => app.eventName === 'odd.json');
    const r = await page.evaluate(() => {
      const { hits, energy, lines } = app.event;
      app.inside.enter();
      const out = { hits: hits.length, energy, lines: lines.length, far: Math.max(...lines.flatMap((l) => l.pts.map((p) => p.length()))), name: app.inside.quanta.process.name, said: document.getElementById('source').textContent };
      app.inside.leave();
      return out;
    });
    check(r.hits === 1 && r.energy === 2 && r.lines < 450 && r.far < 51 && typeof r.name === 'string' && / 2 GeV$/.test(r.said), JSON.stringify(r));
    clean(page);
    // One that fails only when it is shown.
    const kept = await page.evaluate(async () => {
      const before = [...app.events];
      const n = app.world.children.length;
      const show = app.showCurrent;
      app.showCurrent = function (...a) { if (!before.includes(app.events[0])) throw new Error('cannot be shown'); return show.apply(this, a); };
      await app.openFiles([new File([JSON.stringify({ tracks: [] })], 'bad.json')]);
      delete app.showCurrent;
      return [app.events.length === before.length && app.events.every((e, i) => e === before[i]), app.world.children.length === n, app.events[0].view.visible, document.getElementById('bad').textContent].join();
    });
    check(kept === 'true,true,true,bad.json: cannot be shown', kept);
  },

  async 'while it loads there is only the title and how far it is, and then nothing jumps'() {
    for (const query of ['?nolens', '?nolens&embed', '?nolens&kiosk']) {
      let go;
      const held = new Promise((ok) => { go = ok; });
      const context = await here.getStore().browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
      here.getStore().contexts.push(context);
      const page = await context.newPage();
      await page.addInitScript(() => Object.defineProperty(window, 'devicePixelRatio', { get: () => 0.25 })); // as in open()
      await page.route('**/detector.bin*', async (r) => { await held; await r.continue(); });
      await page.goto(`${URL_}${query}`, { timeout: 45000 });
      const look = () => page.evaluate(() => {
        const at = (q) => Math.round(document.querySelector(q).getBoundingClientRect().top);
        const seen = (q) => { const e = document.querySelector(q); const c = getComputedStyle(e); return c.visibility !== 'hidden' && c.opacity === '1' && e.getBoundingClientRect().height > 0; };
        return { text: document.getElementById('status').textContent, status: at('#status'), explore: at('#explore'), title: at('h1'), seen: ['#gl', 'footer', '.enter', '.press'].map(seen).join() };
      });
      const before = await look();
      go();
      await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 45000 });
      await page.evaluate(() => { app.renderer.render = () => {}; }); // this is about the page, not about drawing in software
      await page.waitForFunction(() => getComputedStyle(document.getElementById('gl')).opacity === '1');
      const after = await look();
      const small = query.includes('embed'); // of the controls it has only the button for a run
      check(/^Loading/.test(before.text) && before.seen === 'false,false,false,false' && (small || Math.abs(before.status - before.explore) < 8), `${query} while loading: ${JSON.stringify(before)}`);
      check(!after.text && after.seen === (small || query.includes('kiosk') ? 'true,true,false,false' : 'true,true,true,true') && after.title === before.title && (small || query.includes('kiosk') || after.explore === before.explore), `${query} then: ${JSON.stringify([before, after])}`);
    }
  },

  async 'a failed download is explained'() {
    const page = await open({ route: (p) => p.route('**/detector.bin*', (r) => r.fulfill({ status: 503 })) });
    check(await page.evaluate(() => /HTTP 503/.test(document.getElementById('error').textContent) && document.getElementById('vr').hidden), 'no message, or VR offered without a detector');
  },

  async 'the detector is a small file, and comes out of it whole'() {
    const page = await open({ headset: false });
    const r = await page.evaluate(async () => {
      const { info, geometry: g } = app.detector;
      const { aPlace, aNormal, aPart } = g.attributes;
      const of = (a, f) => { let n = 0; for (let i = 0; i < a.count; i++) n += f(i) ? 1 : 0; return n / a.count; };
      return {
        bytes: (await (await fetch(`../vr/detector.bin?v=${info.version}`)).arrayBuffer()).byteLength, told: info.bytes,
        normals: of(aNormal, (i) => Math.abs(Math.hypot(...['getX', 'getY', 'getZ'].map((k) => (aNormal[k](i) << 24) >> 24)) / 127 - 1) < 0.02),
        parts: of(aPart, (i) => aPart.getX(i) < info.groups.length && aPart.getY(i) % 32 < info.sectors),
        inside: of(aPlace, (i) => Math.hypot(aPlace.getX(i), aPlace.getY(i)) * info.extent < 6),
        index: of(g.index, (i) => g.index.getX(i) < aPlace.count), last: g.index.getX(g.index.count - 1), count: aPlace.count,
      };
    });
    check(r.bytes === r.told && r.bytes < 250000, `its size: ${JSON.stringify(r)}`);
    check(r.normals === 1 && r.parts === 1 && r.inside === 1 && r.index === 1 && r.last > r.count - 100, JSON.stringify(r));
    clean(page);
    return `${(r.bytes / 1000).toFixed(0)} kB`;
  },

  async 'the detector and the events are asked for together with the script, and once'() {
    const asked = [];
    const said = [];
    const page = await open({ headset: false, route: async (p) => {
      p.on('request', (r) => asked.push(r.url().replace(/.*\/vr\//, '')));
      p.on('console', (m) => { if (/preload/.test(m.text())) said.push(m.text()); });
    } });
    const r = await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /detector\.bin|event_/.test(e.name)).map((e) => e.initiatorType));
    check(r.length === 11 && r.every((x) => x === 'link'), `asked for by ${r}`);
    const files = asked.filter((u) => /^(detector|events)/.test(u));
    check(files.length === 11 && new Set(files).size === 11, `asked for ${files}`);
    await page.waitForTimeout(4000); // after which the browser says what it has loaded for nothing
    check(!said.length, said[0]);
    clean(page);
  },

  async 'a phone does without the shaders of a headset, which has all of them before it starts'() {
    const count = (p) => p.addInitScript(() => { window.links = 0; const { linkProgram } = WebGL2RenderingContext.prototype; WebGL2RenderingContext.prototype.linkProgram = function (a) { links++; return linkProgram.call(this, a); }; });
    const phone = await open({ headset: false, phone: true, query: '', route: count });
    const flat = await phone.evaluate(async () => {
      app.renderer.setAnimationLoop(null);
      const at = [app.renderer.info.programs.length];
      const seen = () => [app.panel, app.run.chart, app.inside.immerse.veil, ...app.input.hands.map((h) => h.ray), ...app.events.map((e) => e.view)].map((o) => o.visible).join();
      const was = seen();
      // A headset is plugged in.
      const xr = navigator.xr ?? {};
      Object.defineProperty(xr, 'isSessionSupported', { value: async () => true, configurable: true });
      if (!navigator.xr) Object.defineProperty(navigator, 'xr', { value: xr, configurable: true });
      let last;
      const { draw } = app;
      app.draw = function (...a) { last = a[0]; return draw.apply(this, a); };
      await app.modes();
      at.push(app.renderer.info.programs.length);
      return { at, same: seen() === was, last };
    });
    check(flat.at[0] < 40 && flat.at[1] > flat.at[0] + 10 && flat.same && flat.last === true, `on a phone: ${JSON.stringify(flat)}`);
    await phone.context().close();
    const page = await open({ query: '', route: count });
    await page.evaluate(() => { app.lens.sharpness = async () => 1; window.links = 0; });
    await enter(page);
    const late = await page.evaluate(async () => {
      await t.frames(5);
      app.run.start(); app.toggleChart(true); await t.frames(5);
      app.run.end();
      for (const h of app.input.hands) { h.tips.update = () => {}; h.tips.visible = true; }
      await t.frames(3);
      app.inside.immerse.toggle(true); await t.frames(5);
      if (!app.inside.immerse.on) throw new Error('not in the collision');
      return links;
    });
    check(late === 0, `${late} compiled in the session`);
    clean(page);
    return `${flat.at[0]} on a phone, ${flat.at[1] - flat.at[0]} more for a headset`;
  },

  async 'shadows are redrawn only when the detector changes'() {
    const page = await open({ full: true });
    const r = await page.evaluate(async () => {
      let n = 0;
      const { shadow, renderer } = app;
      const render = renderer.render;
      renderer.render = function (scene, ...a) { if (scene === shadow.scene) n++; return render.call(this, scene, ...a); };
      const wait = () => new Promise((r) => { let k = 4; const f = () => (--k ? requestAnimationFrame(f) : r()); f(); });
      const seen = [];
      await wait(); seen.push(n);
      app.setCut(45); await wait(); seen.push(n);
      app.toggleGroup(8); await wait(); seen.push(n);
      app.stepEvent(1); await wait(); seen.push(n);
      return seen.join();
    });
    check(r === '0,1,2,2', r);
    clean(page);
  },

  async 'a view that stands still is drawn over a copy, and looks the same'() {
    const page = await open({ headset: false, query: '?lens', full: true, motion: 'no-preference' });
    const r = await page.evaluate(() => {
      const { renderer, plate, light, lens, camera, orbit } = app;
      const gl = renderer.getContext();
      renderer.setAnimationLoop(null);
      app.setCut(90);
      app.hold();
      const [w, h] = [gl.drawingBufferWidth, gl.drawingBufferHeight];
      const read = (over, d) => { const p = new Uint8Array(w * h * 4); lens.render(renderer, app.scene, camera, d, 1, over); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); return p; };
      const { view } = app.events[0];
      app.bib.visible = false;
      const out = [];
      // Before a collision, at its flash, from close by, and after it.
      for (const [front, d] of [[-2, 18], [0.05, 18], [0.6, 18], [0.3, 2.5], [1e9, 18]]) {
        camera.position.setLength(d);
        orbit.update(0);
        app.reach();
        view.front = light.uFront.value = front;
        light.uNear.value = Math.min(1, d / 16);
        for (const dt of [0.02, 0.2]) plate.look(camera, d, dt);
        const plain = read(null, d);
        const over = read(plate, d);
        let sum = 0;
        let odd = 0;
        for (let i = 0; i < plain.length; i++) { const x = Math.abs(plain[i] - over[i]); sum += x; if (x > 12) odd++; }
        out.push({ front, using: plate.using, mean: sum / plain.length, odd: odd / plain.length, lit: plain.reduce((s, x) => s + x, 0) / plain.length });
      }
      // The flash alone needs no new copy; any of these does.
      const { made } = plate;
      const again = (change) => { change(); plate.look(camera, 18, 0.02); const kept = plate.same(plate.held); plate.look(camera, 18, 0.2); read(plate, 18); return kept; };
      const kept = [() => { light.uFront.value = 1; }, () => { light.uTime.value += 1; }].map(again);
      const anew = [() => camera.position.multiplyScalar(1.01), () => app.cutTo(45), () => app.toggleGroup(8), () => app.toggleLattice(false), () => app.setHaze(false), () => app.setFine(false)].map(again);
      return { out, kept, anew, made: plate.made - made, shown: app.detector.visible && app.studio.dome.visible && !plate.back.visible };
    });
    check(r.out.every((x) => x.using && x.mean < 0.4 && x.odd < 0.004 && x.lit > 5), `the copy looks different: ${JSON.stringify(r.out)}`);
    check(r.kept.every((x) => x) && !r.anew.some((x) => x) && r.made === r.anew.length && r.shown, `when it is made again: ${JSON.stringify(r)}`);
    clean(page);
    return `off by ${Math.max(...r.out.map((x) => x.mean)).toFixed(2)} of 255 at most`;
  },

  async 'the view comes to rest without a jump, and then its light stays as it is'() {
    const page = await open({ headset: false, phone: true, query: '', motion: 'no-preference' });
    const r = await page.evaluate(async () => {
      const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
      app.setCut(90); // not the opening
      app.touched = true; // no hand that shows how, and moves the view a little
      app.orbit.autoRotate = false;
      for (const p of app.paces) p.tick = () => false; // how fast this machine is does not matter
      app.paces[0].level = 6; app.paces[1].level = 0; // a slow phone: all of it only at rest
      app.sizeLens();
      const c = app.camera;
      // A swipe that is let go.
      const at = c.position.clone(); const steps = [];
      const frame = app.watch;
      app.watch = function (time) { steps.push(at.distanceTo(c.position)); at.copy(c.position); return frame.call(this, time); };
      app.orbit._sphericalDelta.theta = 0.15;
      for (let i = 0; i < 5000 && !(steps.length > 20 && steps.at(-1) === 0); i++) await wait(10); // a slow machine takes its time
      const pixel = (2 * Math.tan((c.fov * Math.PI) / 360) * app.orbit.getDistance()) / app.renderer.domElement.height;
      const n = steps.findLastIndex((v) => v > 0);
      const jump = Math.max(...steps.slice(3, n + 1).map((v, i, a) => (i ? v - a[i - 1] : 0))) / pixel;
      // What the light does from then on.
      const seen = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 3000 || (!app.dozing && performance.now() - t0 < 25000)) { seen.push([app.light.uHaze.value, app.light.uFine.value].join()); await wait(15); }
      const turns = seen.filter((v, i) => i && v !== seen[i - 1]).length;
      return { frames: n, jump, last: steps[n] / pixel, turns, resting: app.resting, dozing: app.dozing };
    });
    check(r.frames > 20 && r.jump < 0.1 && r.last < 0.1, `it jumps: ${JSON.stringify(r)}`);
    check(r.turns === 0 && r.resting === 1 && r.dozing, `the light changes: ${JSON.stringify(r)}`);
    clean(page);
    return `the last step is ${r.last.toFixed(3)} pixels`;
  },

  async 'nothing is drawn when nothing moves'() {
    const page = await open({ headset: false, phone: true, query: '?lens', motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      let n = 0;
      app.lens.render = () => { n++; };
      app.lens.sharpness = async () => 1;
      app.touched = true;
      app.setCut(90);
      const frames = (s) => { n = 0; for (let i = 0; i < Math.round(s / 0.02); i++) app.frame(app.last + 20); return n / Math.round(s / 0.02); };
      const out = { drifts: frames(8) };
      app.hold();
      frames(10); // the collision, and the background dies away
      out.dust = frames(2);
      app.studio.haze = false; app.studio.breathe(0);
      frames(2);
      out.still = frames(4);
      app.changed(); out.changed = frames(0.5);
      frames(4);
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })); out.hand = frames(0.5);
      frames(4);
      app.stepEvent(1); out.event = frames(3);
      frames(8);
      app.view([0, 0, 18]); out.glide = frames(1);
      frames(8);
      app.run.start(); out.run = frames(3);
      app.run.end();
      frames(8);
      out.after = frames(2);
      // A screen that shows 120 a second gets 60 of them while the view drifts and nobody is there.
      const fast = (ms) => { n = 0; for (let t = 0; t < 2000; t += ms) app.frame(T += ms); return Math.round(n / 2); };
      app.orbit.autoRotate = true;
      frames(2);
      let T = app.last;
      out.screens = [1000 / 60, 1000 / 90, 1000 / 120].map(fast);
      app.awake = 9;
      out.screens.push(fast(1000 / 120));
      // Without the lens it is the same, also when that goes in the middle of a pull.
      app.renderer.render = () => { n++; };
      app.pullTo(null);
      app.setLens(false);
      out.plainDrifts = frames(2);
      app.hold();
      frames(4);
      out.plain = frames(4);
      app.stepEvent(1); out.plainEvent = frames(3);
      return out;
    });
    check(r.plainDrifts === 1 && r.plainEvent === 1 && r.plain < 0.04, `without the lens: ${JSON.stringify(r)}`);
    check([60, 90, 60, 120].every((k, i) => Math.abs(r.screens[i] - k) <= 1), `drawings a second: ${r.screens}`);
    const all = ['drifts', 'changed', 'hand', 'event', 'glide', 'run'];
    check(all.every((k) => r[k] === 1) && r.dust > 0.15 && r.dust < 0.3 && r.still > 0 && r.still < 0.04 && r.after < 0.04, JSON.stringify(r));
    clean(page);
    return `${(50 * r.dust).toFixed(0)} of 50 frames a second with dust, ${(50 * r.still).toFixed(0)} without`;
  },

  async 'the lens draws, keeps out of the headset, and draws less if slow'() {
    const page = await open({ query: '', full: true });
    const r = await page.evaluate(async () => {
      app.renderer.setAnimationLoop(null);
      const wide = () => app.lens.sharp.width / app.renderer.domElement.width;
      app.plate.rested = app.resting = 0; // the pace of a view that moves
      const { pace, bib } = app;
      let at = 0;
      const fresh = () => { app.lensOn = true; Object.assign(pace, { level: 0, strikes: 0, easy: 0, wait: 3000, since: Infinity, trial: false, window: { t: 0, n: 0, worst: 0 } }); app.sizeLens(); app.studio.breathe(0); app.seen = at; };
      const has = () => [Number(wide().toFixed(2)), app.light.uHaze.value, app.light.uFine.value, document.body.classList.contains('lean')].join(' ');
      const go = (seconds, ms) => { for (let t = 0; t < seconds * 1000; t += ms) app.watch(at += ms); return has(); };
      const out = {};
      fresh(); out.even = [go(5, 16.7), go(60, 25), go(60, 33.4)]; // down to 30 a second nothing goes
      out.once = [go(0.75, 45), go(3, 16.7), go(0.9, 900), go(3, 16.7)]; // and a hitch is nothing, short or long
      out.late = [go(2.4, 45), go(1.6, 45), go(1.6, 45)]; // the air first, then pixels
      const sheet = () => getComputedStyle(document.getElementById('options')).backdropFilter;
      go(20, 83);
      out.end = [has(), app.lensOn, bib.share < 1, sheet()]; // never all pixels without the lens
      app.still(); out.end.push(has());
      // More than 30 a second is time for more pixels, at once; at 30 it only tries.
      out.cool = [go(27, 33.4), go(5, 16.7), go(4, 16.7), go(4, 16.7), sheet() !== 'none'];
      // After a run, or in its pause, there is no waiting: all of it is back at once, and stays if there is time.
      out.after = ['end', 'pause'].map((how) => {
        fresh(); app.run.start(); go(20, 83); pace.wait = 30000;
        const low = has();
        if (how === 'end') app.run.end(); else app.run.play(false);
        app.seen = at;
        const size = wide();
        const high = go(5, 33.4);
        // If there is not, it goes to the best that there is time for, without trying each.
        pace.relax(); app.sizeLens(); app.seen = at;
        const slow = [go(0.6, 70), wide()][1].toFixed(2);
        app.run.end();
        return [low, size, high, slow].join();
      });
      // A try that is too much makes it wait longer for the next, not for ever.
      fresh(); go(20, 83); for (let i = 0; i < 9; i++) { go(40, 33.4); go(2, 50); } out.wait = pace.wait;
      fresh();
      // A large screen has no more pixels behind the lens than there is memory for, whatever the pace.
      const { renderer, lens, plate } = app;
      const real = renderer.domElement;
      const { size } = plate;
      for (const o of [lens, plate]) o.setSize = (...a) => { plate.size = a; };
      out.big = [[5120, 2880, 0], [5120, 2880, 6], [3024, 1964, 0], [1280, 800, 0]].map(([width, height, level]) => { renderer.domElement = { width, height }; pace.level = level; app.sizeLens(); return plate.size.join('x'); });
      renderer.domElement = real; plate.size = size; delete lens.setSize; delete plate.setSize; pace.level = 0;
      app.sizeLens();
      app.setCut(app.cut); app.draw(false);
      return out;
    });
    check(r.big.join() === '3266x1837,2150x1210,3024x1964,1280x800', `on large screens: ${r.big}`);
    const all = '1 1 1 false';
    check([...r.even, ...r.once].every((x) => x === all), `something went too soon: ${JSON.stringify(r)}`);
    check(r.late.join() === '1 0 1 true,0.85 0 1 true,0.7 0 1 true', `the order in which things go: ${JSON.stringify(r)}`);
    check(r.end.join() === '0.42 0 0 true,true,true,none,0.42 0 0 true', `as slow as can be: ${JSON.stringify(r)}`);
    check(r.after.every((x) => x === `0.42 0 0 true,1,${all},0.60`), `quality after a run: ${JSON.stringify(r.after)}`);
    check(r.cool.join() === `0.5 0 1 true,0.7 0 1 true,${all},${all},true` && r.wait > 3000 && r.wait <= 30000, `all comes back: ${JSON.stringify(r)}`);
    await page.evaluate(() => app.renderer.setAnimationLoop((time, frame) => app.frame(time, frame)));
    await enter(page);
    const inside = await page.evaluate(async () => {
      let used = 0;
      app.lensOn = true;
      const draw = app.lens.render;
      app.lens.render = function (...a) { used++; return draw.apply(this, a); };
      await t.frames(4);
      return used;
    });
    check(inside === 0, 'depth of field ran in the headset');
    clean(page);
  },

  async 'a headset that cannot keep up gets lighter work, and remembers'() {
    const page = await open();
    await enter(page);
    const r = await page.evaluate(async () => {
      const { stats, light, renderer } = app;
      app.renderer.setAnimationLoop(null);
      const session = { visibilityState: 'visible' };
      const run = (seconds, ms, busy) => { for (let i = 0; i < (seconds * 1000) / ms; i++) stats.tick(stats.last + ms, session, renderer, busy); };
      stats.start({ frameRate: 90 }, renderer); stats.last = 1000;
      const out = [light.uFine.value];
      run(5, 11); out.push(light.uFine.value);      // steady: nothing changes
      run(1.2, 25); run(3, 11); out.push(light.uFine.value); // one bad second: nothing
      run(5, 25); out.push(light.uFine.value);      // a trend: the plainer light
      const next = () => { stats.start({ frameRate: 90 }, renderer); stats.last = 1000; out.push(light.uFine.value); };
      next();                                       // a smaller picture, and all of the light again
      run(5, 25); next();                           // still too much: this is what it can do
      // Just under 70 frames a second is a little too slow, and costs a little.
      Object.assign(stats, { size: 0, from: 0 });
      const at = [];
      const see = () => at.push(`${renderer.xr.getFoveation?.() ?? ''}/${light.uFine.value}/${stats.step}`);
      const begin = (frameRate) => { stats.start({ frameRate }, renderer); stats.last = 1000; };
      begin(72); run(6, 1000 / 71); see();          // fast enough
      run(6, 1000 / 68, true); see();               // the light is being gathered: that passes
      begin(72); run(2.2, 1000 / 68); see(); run(2.1, 1000 / 68); see(); run(2.1, 1000 / 68); see();
      const { size } = stats;
      run(64, 1000 / 72); see(); run(2.1, 1000 / 68); see(); // it tries a little more after a minute, and that is too much
      run(64, 1000 / 72); see(); run(60, 1000 / 72); see(); // so it waits for two
      begin(60); run(6, 1000 / 60); see();          // all that this display can show
      stats.start({}, renderer); stats.last = 1000; run(6, 1000 / 60); see(); // a headset that does not say
      return { steps: out.join(), little: at.map((x) => x.split('/').slice(1).join(':')).join(), size };
    });
    check(r.steps === '1.8,1.8,1.8,1,1.8,1', JSON.stringify(r));
    check(r.little === '1.8:0,1.8:0,1.8:1,1:2,0:3,1:2,0:3,0:3,1:2,1.8:0,1.8:0' && r.size === 1, JSON.stringify(r));
  },

  async 'on a phone, pinching moves the camera and never the page'() {
    const page = await open({ phone: true });
    const state = () => page.evaluate(() => ({ d: app.orbit.getDistance(), turn: app.orbit.getAzimuthalAngle(), page: visualViewport.scale, wide: document.documentElement.scrollWidth <= innerWidth }));
    const before = await state();
    check(before.wide, 'the page is wider than the phone');
    const cut = await page.evaluate(() => app.cut);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const seen = [];
    for (const y of [420, 125, 780]) { // over the detector, the title's buttons, the slider
      await page.evaluate((d) => { app.hold(); app.camera.position.setLength(d); }, before.d);
      await page.waitForTimeout(100);
      await touch('touchStart', [[180, y], [210, y]]);
      for (let k = 1; k <= 6; k++) await touch('touchMove', [[180 - 6 * k, y], [210 + 6 * k, y]]);
      await touch('touchEnd', []);
      await page.waitForTimeout(300);
      seen.push(await state());
      near(seen.at(-1).page, 1, 1e-3, `pinch at ${y} zoomed the page`);
    }
    check(await page.evaluate(() => app.cut) === cut, 'a pinch moved the slider');
    check(seen.every((s) => s.d < before.d * 0.8), `pinch did not bring the camera closer: ${before.d} → ${seen.map((s) => s.d)}`);
    // Over the words of a run, of the tour and of the collision, and with fingers on their buttons.
    const on = async (what, a, b) => {
      await page.evaluate(() => { app.hold(); app.glide = null; app.orbit.enableDamping = false; app.camera.position.setLength(14); });
      await page.waitForTimeout(100);
      const from = (await state()).d;
      const [p, q] = await page.evaluate((ids) => ids.map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left + Math.min(20, r.width / 2), r.top + r.height / 2]; }), [a, b]);
      if (a === b) q[0] += 40;
      const apart = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const way = [(q[0] - p[0]) / apart, (q[1] - p[1]) / apart];
      await touch('touchStart', [p]); await touch('touchStart', [p, q]);
      for (let k = 1; k <= 6; k++) await touch('touchMove', [p, [q[0] + way[0] * 6 * k, q[1] + way[1] * 6 * k]]);
      await touch('touchEnd', []);
      await page.waitForTimeout(250);
      const now = await state();
      check(now.d < from * 0.95 && now.page === 1, `${what}: ${from} → ${now.d}`);
    };
    await page.evaluate(() => app.run.start());
    await page.waitForTimeout(200);
    await on('the words of a run', 'r-head', 'r-head');
    await on('a button and the words', 'r-play', 'r-head');
    await on('two buttons', 'r-play', 'r-end');
    check(await page.evaluate(() => app.run.on && app.run.playing), 'a pinch pressed a button');
    await page.touchscreen.tap(...await page.evaluate(() => { const r = document.getElementById('r-play').getBoundingClientRect(); return [r.left + 20, r.top + 20]; }));
    check(await page.evaluate(() => app.run.on && !app.run.playing), 'a tap after a pinch did not press the button');
    await page.evaluate(() => { app.run.end(); app.orbit.enableDamping = true; app.camera.position.setLength(14); });
    check(await page.evaluate(() => ['tour', 'inside', 'run'].every((id) => getComputedStyle(document.getElementById(id)).pointerEvents === 'none')), 'words in the way');
    seen.push(await state());
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(200);
    const pinched = await state();
    near(pinched.d, seen.at(-1).d, 0.05, 'turning the phone lost the zoom');
    await page.setViewportSize({ width: 390, height: 844 });
    // The touch below lands only once the page has laid itself out again.
    await page.waitForFunction(() => innerWidth === 390 && document.getElementById('gl').clientWidth === 390);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    check(await page.evaluate(() => document.elementFromPoint(200, 420).id === 'gl'), 'the detector is not under the finger');
    await touch('touchStart', [[200, 420]]);
    for (let k = 1; k <= 6; k++) await touch('touchMove', [[200 + 15 * k, 420]]);
    await touch('touchEnd', []);
    await page.waitForFunction((was) => Math.abs(app.orbit.getAzimuthalAngle() - was) > 0.2, pinched.turn, { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(200);
    const turned = await state();
    check(Math.abs(turned.turn - pinched.turn) > 0.2, 'one finger does not turn the detector');
    near(turned.d, pinched.d, 0.05, 'turning changed the distance');
    clean(page);
  },

  async 'the magnets start where the detector ends, and stay out of a real room'() {
    const page = await open();
    const r = await page.evaluate(async () => {
      const g = app.lattice.geometry;
      g.computeBoundingBox();
      const p = g.attributes.position;
      let near = 1e9;
      for (let i = 0; i < p.count; i++) near = Math.min(near, Math.abs(p.getZ(i)));
      app.toggleLattice(false);
      const off = !app.lattice.visible;
      app.toggleLattice(true);
      return { near, far: g.boundingBox.max.z, both: g.boundingBox.min.z, wide: g.boundingBox.max.x, off, tris: p.count / 3, nan: p.array.some(Number.isNaN) };
    });
    check(r.near > 5.96 && r.far > 60 && Math.abs(r.both + r.far) < 1e-4 && r.wide < 0.7 && r.off && !r.nan && r.tris < 60000, JSON.stringify(r));
    await page.evaluate(() => app.start('immersive-ar'));
    await page.waitForFunction(() => app.panel.visible);
    check(await page.evaluate(() => !app.lattice.visible), 'magnets over passthrough');
    await page.evaluate(() => app.exit());
    await page.waitForFunction(() => !app.renderer.xr.isPresenting && app.lattice.visible);
    clean(page);
    return `${(r.tris / 1000).toFixed(0)}k triangles`;
  },

  async 'tracks are smooth, go through every point of the file, and stay cheap'() {
    const page = await open();
    const r = await page.evaluate(async () => {
      const V = app.camera.position.constructor;
      const out = { bend: 0, axis: 0, miss: 0, wild: 0, most: 0 };
      for (let i = 0; i < 10; i++) {
        const { event, children } = app.events[i].view;
        const json = await (await fetch(document.querySelector('.about a[download]').href.replace(/event_\d+/, `event_000${i}`))).json();
        out.most = Math.max(out.most, children[0].geometry.index.count / 3);
        json.tracks.forEach(({ points }, t) => {
          const { pts, dirs } = event.lines[t];
          for (let k = 1; k < pts.length - 1; k++) out.bend = Math.max(out.bend, new V().subVectors(pts[k], pts[k - 1]).angleTo(new V().subVectors(pts[k + 1], pts[k])));
          for (let k = 1; k < pts.length; k++) out.axis = Math.max(out.axis, dirs[k].angleTo(new V().subVectors(pts[k], pts[k - 1])));
          // How far a point of the file is from the line, and the line's length against that of the file.
          let k = 1;
          const a = new V(); const b = new V();
          for (const p of points) {
            const q = new V(...p).divideScalar(1000);
            const gap = () => { a.subVectors(pts[k], pts[k - 1]); b.subVectors(q, pts[k - 1]); return b.addScaledVector(a, -Math.min(1, Math.max(0, b.dot(a) / a.lengthSq()))).length(); };
            let d = gap();
            while (k < pts.length - 1) { k++; const e = gap(); if (e > d) { k--; break; } d = e; }
            out.miss = Math.max(out.miss, d);
          }
          const long = (l) => l.reduce((s, p, j) => s + (j ? p.distanceTo(l[j - 1]) : 0), 0);
          out.wild = Math.max(out.wild, Math.abs(long(pts) / long(points.map((p) => new V(...p).divideScalar(1000))) - 1));
        });
      }
      return out;
    });
    check(r.bend < 0.08 && r.axis < 0.08, `it bends: ${JSON.stringify(r)}`);
    check(r.miss < 0.002 && r.wild < 0.005, `it leaves the points: ${JSON.stringify(r)}`);
    check(r.most < 30000, `triangles: ${JSON.stringify(r)}`);
    clean(page);
    return `at most ${(r.bend * 57.3).toFixed(1)}° from piece to piece, ${(r.miss * 1000).toFixed(1)} mm off`;
  },

  async 'labels can be read on a small phone, and none touches the next'() {
    const page = await open({ headset: false });
    for (const [width, height] of [[360, 640], [390, 844], [844, 390], [1280, 800], [320, 240]]) { // the last as in another page
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => app.camera.aspect === w / h, [width, height]);
      const r = await page.evaluate(() => {
        const { renderer, labels, scene, camera } = app;
        renderer.setAnimationLoop(null);
        app.events.forEach((e) => { e.view.visible = false; });
        for (const m of [app.detector, app.studio, app.lattice, app.beams, app.bib]) m.visible = false;
        renderer.setSize(innerWidth, innerHeight, false);
        app.setCut(90);
        camera.position.set(13.6, 7.2, 10.2).setLength(app.fitting());
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();
        for (let i = 0; i < 40; i++) labels.update(camera.position, 0.05);
        renderer.render(scene, camera);
        const [w, h] = [innerWidth, innerHeight];
        const gl = renderer.getContext();
        const d = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, d);
        const on = (x, y) => d[(y * w + x) * 4 + 1] > 70;
        let right = 0;
        for (let y = 0; y < h; y++) for (let x = right; x < w; x++) if (on(x, y)) right = x;
        // How high each name is, from the bottom up, as far to the left as the widest one goes.
        let top = 0;
        for (let y = 0; y < h; y++) for (let x = w >> 1; x < w; x++) if (on(x, y)) top = y;
        const wide = Math.round(5.6 * Math.max(11, (0.0135 * h) / 2 / Math.tan((camera.fov * Math.PI) / 360)));
        const lines = [];
        for (let y = 0, was = false; y < h; y++) {
          let is = false;
          for (let x = right - wide; x < right; x++) is ||= on(x, y);
          if (is && !was) lines.push(0);
          if (is) lines[lines.length - 1]++;
          was = is;
        }
        return { lines, right, above: h - 1 - top };
      });
      check(r.lines.length === 7 && r.lines.every((n) => n >= (height < 300 ? 7 : 8)) && r.right < width - 2 && r.above > 4, `${width} × ${height}: ${JSON.stringify(r)}`);
    }
    clean(page);
  },

  async 'every example hit is inside the detector, every track starts at the collision'() {
    const page = await open();
    const r = await page.evaluate(() => app.events.map(({ view: { event: e } }) => ({
      title: e.title,
      out: e.hits.filter(({ p }) => { const r = Math.hypot(p.x, p.y); return r > 5.9 || Math.abs(p.z) > 5.97 || (r < 1.85 && Math.abs(p.z) < 2.3); }).length,
      off: e.lines.filter((l) => l.pts[0].length() > 0.001).length,
      energy: e.energy,
    })));
    check(r.length === 10 && new Set(r.map((e) => e.title)).size === 10, 'not ten different events');
    for (const e of r) check(e.title && !e.out && !e.off && e.energy > 0, `bad example: ${JSON.stringify(e)}`);
    clean(page);
  },

  async 'a thumb works the sliders and buttons on a phone'() {
    const page = await open({ phone: true, headset: false });
    // The names of the events stay on one line, whatever the phone, and are whole.
    const { width, height } = page.viewportSize();
    for (const w of [430, 402, 393, 375, 360]) {
      await page.setViewportSize({ width: w, height });
      await page.waitForFunction((w) => app.camera.aspect === w / innerHeight, w);
      const bad = await page.evaluate(() => {
        const e = document.getElementById('event');
        const at = app.eventIndex;
        const out = app.events.flatMap((_, i) => {
          app.eventIndex = i;
          app.showCurrent();
          return e.offsetHeight > 24 || e.scrollWidth > e.clientWidth || parseFloat(getComputedStyle(e).fontSize) < 12 || document.getElementById('physics').getBoundingClientRect().right > innerWidth - 23.5 ? [`${e.textContent} ${e.style.fontSize}`] : [];
        });
        app.eventIndex = at;
        app.showCurrent();
        return out;
      });
      check(!bad.length, `names that do not fit in ${w} px: ${bad}`);
      check(await page.evaluate((of) => { const e = document.getElementById('source'); return e.offsetHeight < 24 && e.scrollWidth <= e.clientWidth && / of 10/.test(e.innerText) === of; }, w >= 380), `the line below the name in ${w} px`);
    }
    await page.setViewportSize({ width, height });
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 0 })) });
    const at = (id) => page.evaluate((i) => { const e = document.getElementById(i); const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, knob: b.left + 14 + ((e.value - e.min) / (e.max - e.min)) * (b.width - 28), value: Number(e.value) }; }, id);
    const got = { cut: () => page.evaluate(() => app.cut), volume: () => page.evaluate(() => Math.round(app.music.volume * 100)) };
    const is = async (id, v, what) => { await page.waitForFunction(([i, n]) => Number(document.getElementById(i).value) === n, [id, v], { timeout: 20000 }).catch(() => {}); check((await at(id)).value === v && await got[id]() === v, `${id} ${what}: ${(await at(id)).value}`); };
    for (const id of ['cut', 'volume']) {
      if (id === 'volume') {
        await page.tap('#open');
        await page.waitForFunction(() => document.getElementById('options').getAnimations().length === 0);
        await page.waitForFunction(() => /^\d+ FPS/.test(document.getElementById('fps').textContent));
        await page.evaluate(() => document.getElementById('volume').scrollIntoView({ block: 'center' }));
        check(await page.evaluate(() => document.getElementById('options').scrollTop === 0), 'the sheet itself scrolled, and its heading with it');
      }
      const b = await at(id);
      check(b.h >= 44 && b.w >= 120, `${id} is ${b.w} × ${b.h}`);
      // Beside the knob and near the edge of the control: nothing jumps, then it follows.
      await touch('touchStart', [b.knob + 20, b.y + 4]);
      check((await at(id)).value === b.value, `${id} jumped when touched`);
      for (const f of [0.3, 0.6, 1]) await touch('touchMove', [b.knob + 20 - f * (b.knob - b.x - 14), b.y - 30]);
      await touch('touchEnd');
      await is(id, 0, 'did not follow the thumb');
      // Far from the knob: it comes to the finger.
      await touch('touchStart', [b.x + b.w - 8, b.y + b.h - 4]);
      await touch('touchEnd');
      const max = id === 'cut' ? 180 : 100;
      await is(id, max, 'did not come to the finger');
      await touch('touchMove', [b.x + 20, b.y + 10]).catch(() => {});
      check((await at(id)).value === max, `${id} moved after it was let go`);
    }
    check(await page.evaluate(() => { const b = document.getElementById('close').getBoundingClientRect(); return b.width >= 44 && b.height >= 44 && b.right <= innerWidth; }), 'the cross is too small to press');
    await page.tap('#close');
    await page.waitForFunction(() => document.getElementById('options').hidden);
    const sizes = (ids) => page.evaluate((list) => list.map((i) => { const b = document.getElementById(i).getBoundingClientRect(); return [i, b.width, b.height, b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight]; }), ids);
    for (const [i, w, h, inside] of await sizes(['prev', 'next', 'physics', 'music', 'open', 'reset', 'save', 'full', 'vr', 'ar'])) check(w >= 44 && h >= 44 && inside, `${i} is ${w} × ${h}`);
    check(await page.evaluate(() => document.querySelector('footer').offsetHeight < 140), 'the controls are not compact');
    const needs = () => page.evaluate(() => document.getElementById('needs').textContent);
    check(await needs() === '', 'a word about headsets before it was asked for');
    await page.tap('#ar');
    check(/^For AR, .*headset/.test(await needs()), 'the AR sign says nothing');
    await page.tap('#vr');
    check(/^For VR, .*VR headset/.test(await needs()), 'the VR sign says nothing');
    check(await page.evaluate(() => !document.getElementById('mode').textContent), 'a label under a finger');
    await page.waitForFunction(() => !document.getElementById('needs').textContent, null, { timeout: 20000 });
    await page.evaluate(() => { window.knocks = []; Object.defineProperty(navigator, 'vibrate', { value: (p) => knocks.push(p) }); });
    await page.tap('#next');
    check(await page.evaluate(() => app.eventIndex === 1), 'next event');
    check(await page.evaluate(() => { app.music.set({ knocks: false }); app.stepEvent(1); app.stepEvent(-1); app.music.set({ knocks: true }); return knocks.length === 1; }), 'a collision is felt once, and not when that is turned off');
    await page.tap('#explore');
    for (const [i, w, h, inside] of await sizes(['t-back', 't-play', 't-next', 't-end'])) check(w > 55 && h >= 44 && inside, `${i} is ${w} × ${h}`);
    await page.tap('#t-next');
    check(await page.evaluate(() => app.tour.i === 1), 'next stop');
    clean(page);
  },

  async 'along the beam is a true x–y view, and everything comes back after it'() {
    const page = await open({ motion: 'no-preference', full: true, query: '?lens' });
    await page.evaluate(async () => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      app.options.toggle(true);
      while (!document.body.classList.contains('options')) await new Promise(requestAnimationFrame); // it sets out once it is drawn
      window.go = (s) => { for (let i = 0; i < Math.round(s / 0.05); i++) { app.lens.render = i % 8 ? () => {} : window.drawn; app.frame(app.last + 50); } };
      window.drawn = app.lens.render;
      const V = app.camera.position.constructor;
      window.at = (...p) => { app.camera.updateMatrixWorld(); const v = new V(...p).project(app.camera); return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight]; };
      window.state = () => ({ flat: app.camera.flat, ends: app.detector.uniforms.uEnds.value, cut: app.cut, slider: Number(document.getElementById('cut').value), labels: app.labels.visible, axis: app.labels.uniforms.uAxis.value, middle: at(0, 0, 0) });
      go(2);
    });
    const before = await page.evaluate(() => state());
    await page.evaluate(() => [...document.querySelectorAll('#views button')].find((b) => /x–y/.test(b.textContent)).click());
    const r = await page.evaluate(() => {
      go(0.45);
      const half = state();
      go(1.6);
      const [o, x, y] = [at(0, 0, 0), at(4, 0, 0), at(0, 4, 0)];
      const off = [-4, -2, 2, 4].flatMap((z) => [[1.5, 0.7], [-3, 4], [0, -5]].map(([a, b]) => Math.hypot(at(a, b, z)[0] - at(a, b, 0)[0], at(a, b, z)[1] - at(a, b, 0)[1])));
      return { half, there: state(), x: [x[0] - o[0], x[1] - o[1]], y: [y[0] - o[0], y[1] - o[1]], off: Math.max(...off) };
    });
    check(r.half.flat > 0.1 && r.half.flat < 0.9 && r.half.cut < 90, `on the way: ${JSON.stringify(r.half)}`);
    const { there } = r;
    check(there.flat === 1 && there.ends === 1 && there.cut === 0 && there.slider === 0 && there.labels && there.axis === 1, `there: ${JSON.stringify(there)}`);
    check(r.off < 0.05 && r.x[0] > 50 && Math.abs(r.x[1]) < 0.05 && Math.abs(r.y[0]) < 0.05 && Math.abs(r.x[0] + r.y[1]) < 0.05, `not a projection on x and y: ${JSON.stringify(r)}`);
    near(there.middle[0], before.middle[0], 1, 'the middle, across');
    near(there.middle[1], before.middle[1], 1, 'the middle, down');
    // The focus finds what is tapped here as well: the end of the muon detector's barrel.
    const tapped = await page.evaluate(async () => {
      app.lens.render = window.drawn;
      app.frame(app.last + 50);
      const [x, y] = at(-3.4, -3.4, 0);
      await app.focusOn({ x, y });
      return app.subject?.toArray();
    });
    check(tapped && Math.abs(tapped[0] + 3.4) < 0.05 && Math.abs(tapped[1] + 3.4) < 0.05 && tapped[2] > 2 && tapped[2] < 4.65, `tapped ${tapped}`);
    // Turning away brings back the ends, the cutaway and perspective.
    await page.evaluate(() => { app.options.toggle(false); app.hold(); app.camera.position.set(3, 1, 18); go(2); });
    const after = await page.evaluate(() => state());
    check(after.flat === 0 && after.ends === 0 && after.cut === 90 && after.axis === 0 && after.labels, `after: ${JSON.stringify(after)}`);
    // A cutaway chosen while there is kept, and the tour begins with a whole detector.
    const kept = await page.evaluate(() => { app.view([0, 0, 18.4]); go(1.5); app.setCut(45); go(0.2); const cut = app.cut; app.view([13, 7, 10]); go(1.5); app.view([0, 0, 18.4]); go(1.5); const out = [cut, app.cut]; app.tour.start(); out.push(app.tour.saved.cut, app.camera.flat); return out; });
    check(kept.join() === '45,0,45,0', `cutaways: ${kept}`);
    clean(page);
  },

  async 'a camera left nearly along the beam lines up with it'() {
    const page = await open({ motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.renderer.render = () => {};
      app.lensOn = false;
      app.setCut(90);
      app.hold();
      const go = (s) => { for (let i = 0; i < Math.round(s / 0.05); i++) app.frame(app.last + 50); };
      const stand = (deg, side = 1) => { const a = (deg * Math.PI) / 180; app.camera.position.set(14 * Math.sin(a), 0, side * 14 * Math.cos(a)); };
      const at = () => [app.xy, app.camera.flat, Math.round(app.camera.position.length()), Math.sign(app.camera.position.z)].join();
      const out = {};
      go(0.1);
      stand(17); go(3); out.wide = at(); // as far as the view of the tunnel
      stand(12); go(0.8); out.early = at();
      go(1.5); out.there = `${at()},${app.cut},${Math.abs(app.camera.position.x).toFixed(3)}`;
      stand(8); go(3); out.left = `${at()},${app.cut}`; // turned a little: it stays there
      stand(4); go(2.4); out.back = at(); // and back
      stand(20); go(0.1); stand(4, -1); go(2.4); out.behind = at();
      stand(20); go(1.5);
      app.orbit.dispatchEvent({ type: 'start' }); stand(4); go(2); out.held = at();
      app.orbit.dispatchEvent({ type: 'end' }); go(1.2); out.released = at();
      stand(20); go(1.5); app.orbit.autoRotate = true; app.orbit.autoRotateSpeed = 0; stand(4); go(2); out.drifting = at();
      return out;
    });
    const want = { wide: 'false,0,14,1', early: 'false,0,14,1', there: 'true,1,14,1,0,0.000', left: 'false,0,14,1,90', back: 'true,1,14,1', behind: 'true,1,14,-1', held: 'false,0,14,1', released: 'true,1,14,1', drifting: 'false,0,14,1' };
    check(JSON.stringify(r) === JSON.stringify(want), JSON.stringify(r));
    clean(page);
  },

  async 'a camera inside the magnets that looks along them goes to the x–y view'() {
    const page = await open({ motion: 'no-preference' });
    const r = await page.evaluate(() => {
      app.renderer.setAnimationLoop(null);
      app.renderer.render = () => {};
      app.lensOn = false;
      app.lattice.visible = app.showLattice = true;
      app.setCut(90);
      app.hold();
      const go = (s) => { for (let i = 0; i < Math.round(s / 0.05); i++) app.frame(app.last + 50); };
      const stand = (from, to) => { app.orbit.target.set(...to); app.camera.position.set(...from); };
      const at = () => [app.xy, app.camera.flat, app.orbit.target.length() < 1e-6, Math.sign(app.camera.position.z), app.camera.position.length() > 14].join();
      const away = () => { stand([12, 6, 10], [0, 0, 0]); go(1.5); };
      const out = {};
      go(0.1);
      stand([0.2, 0.1, 14], [-0.3, -0.2, 12.6]); go(2.2); out.close = at(); // 17° off, 1.5 m from what it looks at
      stand([0.5, 0, app.camera.position.z], [0, 0, 0]); go(2); out.left = at(); // turned a little, and in a magnet still
      away();
      stand([0.2, 0.1, -14], [-0.3, -0.2, -12.6]); go(2.2); out.behind = at();
      away();
      stand([0.2, 0.1, 14], [3, 0.1, 13]); go(2.2); out.across = at(); // the point where it vanishes is out of the picture
      away();
      stand([1.6, 0.1, 14], [1.1, 0.1, 12.6]); go(2.2); out.beside = at();
      away();
      app.lattice.visible = app.showLattice = false;
      stand([0.2, 0.1, 14], [-0.3, -0.2, 12.6]); go(2.2); out.hidden = at();
      return out;
    });
    const want = { close: 'true,1,true,1,true', left: 'false,0,true,1,true', behind: 'true,1,true,-1,true', across: 'false,0,false,1,true', beside: 'false,0,false,1,true', hidden: 'false,0,false,1,true' };
    check(JSON.stringify(r) === JSON.stringify(want), JSON.stringify(r));
    clean(page);
  },

  async 'with nothing sharp in view the focus goes back to the collision, and hunts a little'() {
    const page = await open({ motion: 'no-preference', full: true, query: '?lens' });
    await page.setViewportSize({ width: 320, height: 220 });
    // A picture taken while the focus is being measured is a picture.
    const bright = await page.evaluate(() => {
      app.stills = { short: 200, long: 300, budget: 1e6, views: 2, most: 2 };
      app.lens.sharpness(app.renderer, app.camera);
      const c = app.still();
      return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.reduce((s, x, i) => s + (i % 4 < 3 ? x : 0), 0) / (c.width * c.height);
    });
    check(bright > 20, `the picture is empty: ${bright}`);
    const r = await page.evaluate(async () => {
      app.renderer.setAnimationLoop(null);
      app.setCut(90);
      app.hold();
      // Nothing moves but the focus, so a drawing now and then is enough to measure in.
      // Each is waited for, or they would pile up.
      const gl = app.renderer.getContext();
      const px = new Uint8Array(4);
      const drawn = app.lens.render;
      const { render } = app.renderer;
      let count = 0;
      app.lens.render = function (...a) { if (count++ % 10) return; app.renderer.render = render; drawn.apply(this, a); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); app.renderer.render = () => {}; };
      const { sharpness } = app.lens;
      app.lens.sharpness = function (...a) { app.renderer.render = render; const got = sharpness.apply(this, a); app.renderer.render = () => {}; return got; };
      const run = async (s, until = () => false) => {
        const seen = [];
        for (let i = 0; i < s * 20 && !until(); i++) { app.frame(app.last + 50); seen.push(app.focus); await new Promise((f) => { setTimeout(f, 5); }); }
        return seen;
      };
      await run(1.5);
      const [share, subject] = [app.sharp, app.subject];
      await run(2.5);
      const calm = app.subject === subject;
      // Something in the empty space before the camera.
      app.subject = app.camera.position.clone().multiplyScalar(0.8);
      app.focus = 0.2 * app.camera.position.length();
      const wait = (await run(8, () => app.pull < 1)).length / 20;
      const to = app.camera.position.length();
      const path = await run(4, () => app.pull === 1);
      return { share, calm, wait, to, end: app.focus, at: app.subject?.toArray(), past: Math.max(...path) / to - 1, back: Math.min(...path.slice(path.findIndex((f) => f > to))) / to - 1 };
    });
    check(r.share > 0.02 && r.calm, `it refocused though something was sharp: ${JSON.stringify(r)}`);
    check(r.wait >= 2 && r.wait < 4 && r.at?.join() === '0,0,0' && Math.abs(r.end - r.to) < 0.05, `focus: ${JSON.stringify(r)}`);
    check(r.past > 0.05 && r.past < 0.2 && r.back < -0.01 && r.back > -0.15, `hunting: ${JSON.stringify(r)}`);
    clean(page);
    return `after ${r.wait.toFixed(1)} s, ${(100 * r.past).toFixed(0)} % too far and ${(-100 * r.back).toFixed(0)} % back`;
  },

  async 'the sheet, the detector and the row at the bottom move together, without a jump'() {
    for (const phone of [false, true]) {
      const page = await open({ motion: 'no-preference', phone });
      const r = await page.evaluate(async () => {
        app.setCut(90);
        app.hold();
        app.renderer.render = () => {}; // this is about the page, not about drawing in software
        app.renderer.setAnimationLoop(null);
        const canvas = app.renderer.domElement;
        let sized = 0;
        new MutationObserver((all) => { sized += all.length; }).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
        const sheet = document.getElementById('options');
        const cut = document.querySelector('footer .cut');
        const out = {};
        for (const on of [true, false]) {
          const still = cut.getBoundingClientRect().left;
          app.options.toggle(on);
          while (sheet.classList.contains('up') !== on) await new Promise(requestAnimationFrame);
          // Every animation is held and set by hand, so that a slow machine sees the same.
          const all = document.getAnimations().filter((a) => a.effect.target === sheet || a.effect.target.closest?.('footer'));
          all.forEach((a) => a.pause());
          const from = app.shift.map(Math.abs);
          const rows = [];
          for (let t = 0; t <= 500; t += 20) {
            all.forEach((a) => { a.currentTime = t; });
            if (t) app.stepRoom(0.02);
            rows.push([new DOMMatrix(getComputedStyle(sheet).transform).f, Math.hypot(...app.shift), cut.getBoundingClientRect().left]);
          }
          all.forEach((a) => a.finish());
          const share = (k) => rows.map((v) => (v[k] - rows[0][k]) / (rows.at(-1)[k] - rows[0][k]));
          const [a, b] = [share(0), share(1)];
          out[on ? 'up' : 'down'] = {
            apart: Math.max(...a.map((v, i) => Math.abs(v - b[i]))),
            step: Math.max(...a.slice(1).map((v, i) => v - a[i])), first: a[1], last: 1 - a.at(-4), way: Math.abs(rows[0][0] - rows.at(-1)[0]),
            jump: Math.abs(rows[0][2] - still), end: Math.hypot(...app.shift), from: Math.hypot(...from),
          };
        }
        return { ...out, sized };
      });
      check(r.sized === 0, `drawn anew at another size: ${JSON.stringify(r)}`);
      for (const w of [r.up, r.down]) check(w.apart < 0.02 && w.way > 300 && w.step < 0.2 && w.first < 0.12 && w.last < 0.01 && w.jump < 2, `not together, or not smooth: ${JSON.stringify(r)}`);
      check(r.up.end > 30 && r.down.end === 0, `the detector: ${JSON.stringify(r)}`);
      clean(page);
    }
  },

  async 'the words stand on the row at the bottom and never lie on it, whatever the screen'() {
    const page = await open({ headset: false });
    const bad = [];
    for (const [width, height] of [[820, 1180], [1024, 768], [1280, 800], [844, 390], [667, 375], [390, 844], [360, 640]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => app.camera.aspect === w / h, [width, height]);
      for (const what of ['run', 'inside']) for (const sheet of [false, true]) {
        const r = await page.evaluate(async ([what, sheet]) => {
          app.options.toggle(false);
          if (what === 'run') { app.run.start(); app.run.show(7, true); app.run.play(false); } else { app.run.end(); app.inside.enter(); app.inside.more(true); }
          app.options.toggle(sheet);
          for (const a of document.getAnimations()) a.finish();
          await new Promise((ok) => { requestAnimationFrame(() => setTimeout(ok)); }); // the row is measured after the layout
          const seen = (q) => [...document.querySelectorAll(q)].filter((e) => getComputedStyle(e).visibility !== 'hidden').map((e) => e.getBoundingClientRect()).filter((b) => b.width);
          const words = seen(`#${what}`);
          const others = [...seen('footer > *'), ...(sheet ? seen('#options') : [])];
          const on = words.some((a) => others.some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
          const out = { on, there: words.length, off: words.some((b) => b.top < 0) };
          if (what === 'inside') { app.inside.more(false); app.inside.leave(true); }
          return out;
        }, [what, sheet]);
        // With the sheet open a phone has no room for them.
        const room = !sheet || (width > 700 && height > 520);
        if (r.on || r.off || !!r.there !== room) bad.push([width, height, what, sheet, JSON.stringify(r)].join(' '));
      }
    }
    check(!bad.length, bad.join(' | '));
    clean(page);
  },

  async 'words can be read over the bright parts of the picture'() {
    const page = await open({ headset: false });
    await page.addStyleTag({ content: '#gl { visibility: hidden; } html, body { background: rgb(150, 142, 132) !important; }' }); // as bright as the calorimeters
    const low = [];
    for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => app.camera.aspect === w / h, [width, height]);
      for (const what of ['page', 'tour', 'run', 'inside']) {
        const words = await page.evaluate(async (what) => {
          app.tour.end(); app.run.end(); app.inside.leave(true);
          if (what === 'tour') { app.tour.start(); app.tour.go(5); app.tour.play(false); }
          if (what === 'run') { app.run.start(); app.run.show(7, true); app.run.play(false); }
          if (what === 'inside') { app.inside.enter(); app.inside.more(true); }
          for (const e of document.querySelectorAll('.bare')) e.classList.remove('bare');
          await new Promise((ok) => { requestAnimationFrame(() => setTimeout(ok)); });
          return ['#event', '#source', '.cut', '#cutval', 'footer small a', 'footer small span', '#t-head', '#t-text', '#t-facts dt', '#t-facts dd', '#t-end', '#r-head', '#r-note', '#r-clock', '#i-head', '#i-text', '#i-end'].flatMap((q) => {
            const e = document.querySelector(q);
            if (!e) return [];
            const g = document.createRange(); g.selectNodeContents(e);
            const color = getComputedStyle(e).color;
            return [...g.getClientRects()].filter((b) => b.width > 3 && b.height > 3).map((b) => [q, color, b.left, b.top, b.width, b.height]);
          });
        }, what);
        await page.addStyleTag({ content: '.bare, .bare * { color: transparent !important; text-shadow: none !important; }' });
        await page.evaluate(() => { for (const e of document.querySelectorAll('footer, #tour, #run, #inside')) e.classList.add('bare'); });
        const png = (await page.screenshot()).toString('base64');
        low.push(...await page.evaluate(async ([png, words, where]) => {
          const image = Object.assign(new Image(), { src: `data:image/png;base64,${png}` }); await image.decode();
          const c = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }).getContext('2d'); c.drawImage(image, 0, 0);
          const light = ([r, g, b]) => [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0.05);
          return words.map(([q, color, x, y, w, h]) => [where, q, Math.min(...[0.02, 0.5, 0.98].map((k) => light(color.match(/[\d.]+/g).map(Number)) / light(c.getImageData(x + k * w, y + 1, 1, 1).data))).toFixed(1)]).filter((v) => !(v[2] >= 4.5));
        }, [png, words, `${width} ${what}`]));
        check(words.length > 5, `${what}: ${words.length} words`);
      }
    }
    check(!low.length, `contrast: ${low.map((v) => v.join(' ')).join(' | ')}`);
    clean(page);
  },

  async 'the title of a phone on its side stays clear of the labels and of the sheet'() {
    const page = await open({ headset: false });
    for (const [width, height] of [[844, 390], [667, 375], [740, 360]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => app.camera.aspect === w / h, [width, height]);
      const r = await page.evaluate(() => {
        for (const a of document.getAnimations()) a.finish();
        const box = (q) => document.querySelector(q).getBoundingClientRect();
        const g = document.createRange(); g.selectNodeContents(document.querySelector('h1'));
        const out = { logo: box('.title img').height, right: g.getBoundingClientRect().right, bottom: box('.title').bottom };
        app.options.toggle(true);
        out.sheet = box('#options').left;
        out.beside = g.getBoundingClientRect().right;
        app.options.toggle(false);
        app.inside.enter(); app.inside.more(true);
        out.words = Math.min(...app.events.map(() => { app.stepEvent(1); return box('#inside').top; }));
        app.inside.more(false); app.inside.leave(true);
        return out;
      });
      check(r.logo === 44 && r.right < 340 && r.beside < r.sheet && r.words >= r.bottom, `${width} × ${height}: ${JSON.stringify(r)}`);
    }
    clean(page);
  },

  async 'on a laptop the buttons stay where they are from one event to the next'() {
    const page = await open({ headset: false });
    for (const width of [1210, 1280, 1700]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForFunction((w) => app.camera.aspect === w / 800, width);
      const r = await page.evaluate(() => app.events.map(() => {
        app.stepEvent(1);
        const at = (id) => Math.round(document.getElementById(id).getBoundingClientRect().left);
        return [at('physics'), at('cut'), at('music'), document.querySelector('.event p').scrollWidth <= 310, document.getElementById('source').offsetHeight < 24, document.querySelector('footer').offsetHeight].join();
      }));
      check(new Set(r).size === 1 && r[0].endsWith('true,true,44'), `${width} px: ${r.join(' | ')}`);
    }
    clean(page);
  },

  async 'the end of the tour and a pause of a run lead into the collision'() {
    const page = await open({ headset: false });
    for (const [width, height] of [[360, 640], [390, 844], [667, 375], [740, 360], [844, 390], [1280, 800]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(([w, h]) => app.camera.aspect === w / h, [width, height]);
      for (const what of ['tour', 'run']) {
        const r = await page.evaluate((what) => {
          const [b, box] = [document.getElementById(`${what[0]}-inside`), (q) => document.querySelector(q).getBoundingClientRect()];
          const out = [];
          if (what === 'tour') { app.tour.start(); out.push(b.hidden); app.tour.go(99); app.tour.start(); app.tour.go(document.getElementById('t-line').children.length - 1); } else { app.run.start(); app.run.show(1, true); out.push(b.hidden); app.run.play(false); }
          const at = b.getBoundingClientRect();
          out.push(at.height >= 32, box(`#${what}`).top >= box('.title').bottom - 1, box('footer').height < 140);
          b.click();
          out.push(app.inside.on, app.tour.on, document.getElementById('i-head').textContent.length > 3);
          app.inside.leave(true); app.run.end();
          return out.join();
        }, what);
        check(r === 'true,true,true,true,true,false,true', `${width} × ${height} ${what}: ${r}`);
      }
    }
    // The last stop has facts of its own, and the collisions before it have the numbers of the event.
    const facts = await page.evaluate(() => { app.tour.start(); return [1, 2].map((n) => { app.tour.go(document.getElementById('t-line').children.length - n); return app.tourFacts()[0][0]; }).join(); });
    check(facts === 'Higgs bosons,Tracks', `the facts: ${facts}`);
    clean(page);
  },

  async 'the keyboard goes on where the page does'() {
    const page = await open({ headset: false });
    const on = () => page.evaluate(() => document.activeElement.id);
    const press = async (id, then) => {
      await page.focus(`#${id}`);
      await page.keyboard.press('Enter');
      await page.waitForFunction((then) => document.activeElement.id === then, then, { timeout: 5000 }).catch(() => {});
      check(await on() === then, `after ${id} the focus is on "${await on()}", not ${then}`);
    };
    await press('explore', 't-head');
    await press('t-end', 'explore');
    await press('physics', 'r-head');
    await page.evaluate(() => { app.run.show(1, true); app.run.play(false); });
    await press('r-inside', 'i-head');
    await press('i-end', 'open');
    await press('r-end', 'physics');
    // Someone with a mouse sees no frame around the cross, and someone with keys does.
    const framed = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle === 'solid');
    await press('open', 'close');
    check(await framed(), 'no frame for the keyboard');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('options').hidden);
    await page.click('#open');
    check(await on() === 'close' && !await framed(), `a frame for the mouse: ${await on()} ${await framed()} ${await page.evaluate(() => [app.keyed, app.options.isOpen].join())}`);
    await page.click('#close');
    // What was not on something that went stays where it is.
    await page.focus('#music');
    await page.evaluate(() => app.tour.start());
    check(await on() === 'music', `moved to ${await on()}`);
    clean(page);
  },

  async 'the letters on the keyboard can be turned off, and stay off'() {
    const page = await open({ headset: false });
    const keys = async () => {
      const was = await page.evaluate(() => app.eventIndex);
      await page.keyboard.press('o');
      await page.keyboard.press('ArrowRight'); // not a letter
      return page.evaluate((was) => { const open = app.options.isOpen; app.options.toggle(false); return [open, app.eventIndex !== was, document.querySelector('#keys input').checked].join(); }, was);
    };
    const press = () => page.evaluate(() => { app.renderer.render = () => {}; document.querySelector('#keys input').click(); });
    check(await keys() === 'true,true,true', 'on to begin with');
    await press();
    check(await keys() === 'false,true,false', 'off');
    await again(page);
    check(await keys() === 'false,true,false', 'off after a reload');
    await press();
    check(await keys() === 'true,true,true', 'on again');
    clean(page);
  },

  async 'the view turns and zooms with the keyboard, for whoever comes to it with Tab'() {
    const page = await open({ headset: false });
    const state = () => page.evaluate(() => (app.orbit.update(0), { turn: (app.orbit.getAzimuthalAngle() * 180) / Math.PI, tilt: (app.orbit.getPolarAngle() * 180) / Math.PI, d: app.orbit.getDistance(), event: app.eventIndex, on: document.activeElement.id, frame: getComputedStyle(document.getElementById('gl')).outlineStyle }));
    const press = async (...keys) => { const was = await state(); for (const k of keys) await page.keyboard.press(k); const is = await state(); return { turn: is.turn - was.turn, tilt: is.tilt - was.tilt, zoom: was.d / is.d, event: is.event - was.event }; };
    await page.evaluate(() => { app.hold(); app.orbit.enableDamping = false; });
    await page.keyboard.press('Tab');
    const there = await state();
    check(there.on === 'gl' && there.frame === 'solid', `Tab: ${JSON.stringify(there)}`);
    const [right, up, closer, back] = [await press('ArrowRight', 'ArrowRight'), await press('ArrowUp'), await press('+', '='), await press('-', 'ArrowLeft', 'ArrowDown')];
    near(right.turn, 10, 0.01, 'to the right'); near(up.tilt, -5, 0.01, 'up');
    near(closer.zoom, Math.exp(0.3), 0.001, 'closer'); near(back.zoom, Math.exp(-0.15), 0.001, 'back'); near(back.turn, -5, 0.01, 'to the left'); near(back.tilt, 5, 0.01, 'down');
    check([right, up, closer, back].every((r) => r.event === 0), 'an arrow changed the event, too');
    check((await press('PageDown')).event === 1, 'the key of a remote');
    // It stops at the top.
    await press(...Array(40).fill('ArrowUp')); const top = await state();
    check(top.tilt >= 0 && top.tilt < 0.1, `over the top: ${top.tilt}`);
    // With the mouse nothing is framed, and the arrows are for the events.
    await page.evaluate(() => document.activeElement.blur());
    await page.mouse.click(400, 150);
    const clicked = await press('ArrowRight');
    check(clicked.event === 1 && Math.abs(clicked.turn) < 0.01 && (await state()).frame === 'none', `after a click: ${JSON.stringify(clicked)}`);
    // To another window and back, which the browser tells of with the focus still on the same thing.
    const elsewhere = () => page.evaluate(() => { for (const type of ['blur', 'focus']) document.getElementById('gl').dispatchEvent(new FocusEvent(type)); });
    await elsewhere();
    check((await press('ArrowRight')).event === 1 && (await state()).frame === 'none', 'back from another window after a click');
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Tab');
    await page.evaluate(() => document.getElementById('gl').focus());
    await elsewhere();
    check((await press('ArrowRight')).event === 0 && (await state()).frame === 'solid', 'back from another window with the keyboard');
    // A click also ends it for someone who had come with Tab.
    await page.mouse.click(400, 150);
    check((await press('ArrowRight')).event === 1 && (await state()).frame === 'none', 'a click after Tab');
    clean(page);
  },

  async 'a tap pulls the focus to what was tapped, and the camera can be reset'() {
    const page = await open({ phone: true, query: '?lens' });
    const spot = (p) => page.evaluate((q) => { // where a point of the detector is on the screen, and how far
      const { camera } = app; camera.updateMatrixWorld();
      const v = camera.position.clone().set(...q);
      const z = -v.clone().applyMatrix4(camera.matrixWorldInverse).z;
      v.project(camera);
      return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, z };
    }, p);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 0 })) });
    // The times are given, so that a busy machine does not turn a tap into a long press.
    const tap = async (at) => {
      const timestamp = Date.now() / 1000;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y, id: 0 }], timestamp });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [], timestamp: timestamp + 0.06 });
    };
    await page.evaluate(() => { const { square } = app; app.square = function () { square.call(this); const e = document.getElementById('focus'); const b = e.firstChild.getBoundingClientRect(); app.marked = !e.hidden && [b.left + b.width / 2, b.top + b.height / 2]; }; });
    await page.evaluate(() => { app.detector.visible = true; app.hold(); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }); // the camera stands still
    const home = await page.evaluate(() => app.camera.position.toArray());
    // The lower cut face of the HCal, on the side near the camera and on the far side.
    for (const p of [[3, 0, 2.2], [3, 0, -2.2]]) {
      const at = await spot(p);
      await page.evaluate(() => { app.pulled = []; const { render } = app.lens; app.lens.render = function (r, s, c, f, a) { app.pulled.push(f); return render.call(this, r, s, c, f, a); }; });
      const before = await page.evaluate(() => { app.subjectBefore = app.subject; app.marked = null; return app.focus; });
      await tap(at);
      // A square marks the spot while the focus moves.
      const mark = await page.waitForFunction(() => app.subject !== app.subjectBefore && app.marked).then((h) => h.jsonValue());
      near(mark[0], at.x, 2, 'square, across');
      near(mark[1], at.y, 2, 'square, down');
      await page.waitForFunction(() => app.subject !== app.subjectBefore && app.pull === 1);
      const r = await page.evaluate(() => ({ focus: app.focus, steps: app.pulled }));
      near(r.focus, at.z, 0.35, `focus after a tap at ${p}`);
      const between = r.steps.filter((f) => Math.abs(f - before) > 0.05 && Math.abs(f - r.focus) > 0.05);
      // A slow machine shows few steps of a short pull, but none of them is most of the way.
      const leap = Math.max(...r.steps.map((f, i) => Math.abs(f - (r.steps[i - 1] ?? before)))) / Math.abs(r.focus - before);
      check(between.length >= 2 && leap < 0.7, `the focus jumped: ${r.steps.map((f) => f.toFixed(1))}`);
    }
    // A tap next to what is sharp already: a short pull, a short square, and no louder.
    const pulls = await page.evaluate(async () => {
      const { lens, draw } = app;
      const { distance } = lens;
      const out = [];
      for (const from of [1.5, 1.04, 1]) { // what was sharp, compared with what is tapped
        let ring = 0;
        app.draw = function (...a) { draw.apply(this, a); ring = Math.max(ring, this.ring); };
        lens.distance = async () => { app.focus = 16 * from; return 16; };
        await app.focusOn({ x: innerWidth / 2, y: innerHeight / 2 });
        const square = app.marking.effect.getTiming().duration / 1000;
        while (app.pull < 1) await new Promise(requestAnimationFrame);
        out.push({ time: app.pullTime, square, ring });
      }
      Object.assign(lens, { distance });
      app.draw = draw;
      return out;
    });
    const [long, short, none] = pulls;
    check(long.time > 1.29 && short.time < 0.6 && none.time < 0.27 && long.square > 1.8 && short.square < 1.1 && none.square < 0.8 && short.ring <= long.ring && none.ring <= short.ring + 0.05, `pulls: ${JSON.stringify(pulls)}`);
    await page.waitForFunction(() => document.getElementById('focus').hidden);
    // It stays on its subject while the camera turns; a drag chooses nothing.
    const kept = await page.evaluate(() => app.subject.toArray().join());
    await touch('touchStart', [200, 330]);
    for (let k = 1; k <= 5; k++) await touch('touchMove', [200 + 20 * k, 330]);
    await touch('touchEnd');
    await page.waitForTimeout(500);
    const turned = await page.evaluate(() => { const v = app.camera.position.clone(); app.camera.updateMatrixWorld(); return { kept: app.subject.toArray().join(), focus: app.focus, z: -app.subject.clone().applyMatrix4(app.camera.matrixWorldInverse).z, at: v.toArray() }; });
    check(turned.kept === kept, 'a drag changed the subject');
    near(turned.focus, turned.z, 0.3, 'focus while turning');
    check(Math.hypot(...turned.at.map((v, i) => v - home[i])) > 1, 'the drag did not turn the camera');
    await page.tap('#reset');
    await page.waitForFunction(() => !app.glide);
    const back = await page.evaluate(() => ({ at: app.camera.position.toArray(), subject: app.subject, target: app.orbit.target.length() }));
    check(Math.hypot(...back.at.map((v, i) => v - home[i])) < 0.05 && !back.subject && back.target < 1e-6, `not back: ${JSON.stringify(back)} from ${home}`);
    clean(page);
  },

  async 'the camera is heard when it moves by itself, focuses or zooms, and is quiet otherwise'() {
    const page = await open({ query: '?lens' });
    await page.evaluate(() => { app.hold(); });
    await page.keyboard.press('a'); // sound may start; a click would also set the focus
    await page.waitForFunction(() => app.music.foley);
    const heard = async (act) => {
      await page.waitForFunction(() => app.pull === 1 && !app.glide && !app.tap);
      await page.evaluate(() => { app.heard = []; const f = app.music.foley; f.move = function (r, s, ...a) { app.heard.push([r, s]); return Object.getPrototypeOf(f).move.call(this, r, s, ...a); }; });
      await act();
      await page.waitForTimeout(600);
      await page.waitForFunction(() => app.pull === 1 && !app.glide && !app.tap);
      return page.evaluate(() => [0, 1].map((k) => Math.max(0, ...app.heard.map((h) => h[k]))));
    };
    await page.waitForTimeout(400);
    const still = await heard(() => {});
    check(still[0] < 0.01 && still[1] < 0.01, `heard at rest: ${still}`);
    const pull = await heard(() => page.evaluate(() => { app.pullFrom = app.focus * 2; app.pull = 0; }));
    check(pull[0] > 0.4 && pull[1] === 0, `focus: ${pull}`);
    const zoom = await heard(async () => { await page.mouse.move(320, 200); for (let k = 0; k < 3; k++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(60); } });
    check(zoom[0] > 0.1 && zoom[1] === 0, `zoom: ${zoom}`);
    // The emulated visitor asks for less movement, so say what a glide would do.
    const wave = await page.evaluate(async () => {
      const rate = 24000;
      const ctx = new OfflineAudioContext(1, rate * 6, rate);
      const f = new (Object.getPrototypeOf(app.music.foley).constructor)(ctx);
      f.out.gain.value = 1;
      for (let t = 0; t < 6; t += 1 / 60) {
        const bump = (a, b) => (t > a && t < b ? Math.sin((Math.PI * (t - a)) / (b - a)) : 0);
        f.move(bump(1, 2.3), 1.8 * bump(3.2, 5), t);
      }
      const d = (await ctx.startRendering()).getChannelData(0);
      const level = (a, b) => { let s = 0; for (let i = a * rate | 0; i < b * rate; i++) s += d[i] * d[i]; return 10 * Math.log10(s / ((b - a) * rate) + 1e-12); };
      // Ticks: how many a second, how far apart from silence, and at what pitch.
      const ticks = (a, b) => {
        let n = 0; let env = 0; let quiet = true; let cross = 0; let loud = 0; let peak = 0;
        for (let i = a * rate | 0; i < b * rate; i++) peak = Math.max(peak, Math.abs(d[i]));
        for (let i = a * rate | 0; i < b * rate; i++) {
          env = Math.max(Math.abs(d[i]), env * 0.992);
          if (quiet && env > 0.3 * peak) { n++; quiet = false; } else if (env < 0.12 * peak) quiet = true;
          if (env > 0.12 * peak) { loud++; cross += d[i] < 0 && d[i + 1] >= 0; }
        }
        return { rate: n / (b - a), pitch: (cross * rate) / loud, crest: 20 * Math.log10(peak) - level(a, b) };
      };
      return { rest: level(0, 0.9), lens: level(1.4, 1.9), between: level(2.8, 3.1), servo: level(3.9, 4.3), after: level(5.5, 6),
        slow: ticks(3.2, 3.6), fast: ticks(3.8, 4.4), ring: ticks(1.3, 2), peak: d.reduce((m, x) => Math.max(m, Math.abs(x)), 0) };
    });
    // The machine of a physics run hums on one note, as the rate of crossings is always the same, and stops.
    const hum = await page.evaluate(async () => {
      const rate = 24000;
      const ctx = new OfflineAudioContext(1, rate * 16, rate);
      const f = new (Object.getPrototypeOf(app.music.foley).constructor)(ctx);
      f.out.gain.value = 1;
      const at = (t, act) => ctx.suspend(t).then(() => { act(); ctx.resume(); });
      for (let k = 1; k < 12; k++) at(k * 0.96, () => f.hum(true)); at(11.52, () => f.hum(false));
      const d = (await ctx.startRendering()).getChannelData(0);
      const part = (a, hz) => { let c = 0; let s = 0; for (let i = 0; i < rate; i++) { const x = d[a * rate + i] * (1 - Math.cos((2 * Math.PI * i) / rate)); c += x * Math.cos((2 * Math.PI * hz * i) / rate); s += x * Math.sin((2 * Math.PI * hz * i) / rate); } return Math.hypot(c, s) / rate; };
      const top = (a, b) => { let m = 0; for (let i = a * rate; i < b * rate; i++) m = Math.max(m, Math.abs(d[i])); return m; };
      return { early: part(5, 58.594), late: part(10, 58.594), all: Math.max(...[49, 65.41, 73.42].flatMap((hz) => [part(5, hz), part(10, hz)])), fifth: part(4, 5 * 58.594), octaves: [469, 938, 1875, 3750].map((hz) => part(5, hz) / part(5, hz * 1.03125)), top: [top(4, 5), top(10, 11), top(15, 16)] };
    });
    check(Math.min(hum.early, hum.late) > 8 * hum.all && hum.fifth > 0.2 * hum.early && hum.octaves.every((x) => x > 2), `the hum is not on its note: ${JSON.stringify(hum)}`);
    check(hum.top[0] > 0.05 && hum.top[1] > 0.05 && Math.max(...hum.top) < 0.15 && hum.top[2] < 0.001, `how loud the hum is: ${JSON.stringify(hum)}`);
    const heardAs = JSON.stringify(wave);
    check(wave.rest < -80 && wave.between < -65 && wave.after < -65, `not quiet at rest: ${heardAs}`);
    check(wave.lens > -54 && wave.servo > -54 && wave.lens < -34 && wave.servo < -34 && wave.peak < 0.25, `level: ${heardAs}`);
    check(wave.fast.rate > 1.2 * wave.slow.rate && wave.fast.rate < 25 && wave.ring.rate < 30, `the ticks do not follow the movement, or run together: ${heardAs}`);
    check([wave.slow, wave.fast, wave.ring].every((w) => w.crest > 12), `a tone, not ticks: ${heardAs}`);
    check(wave.fast.pitch > 1.01 * wave.slow.pitch && wave.fast.pitch < 1.2 * wave.slow.pitch, `the pitch should give a little with the speed, and no more: ${heardAs}`);
    // A collision: one deep thud for each event shown, and none while the event is hidden.
    const thuds = await page.evaluate(() => {
      const f = app.music.foley; let n = 0; const out = [];
      f.thud = function (...a) { n++; return Object.getPrototypeOf(f).thud.apply(this, a); };
      app.stepEvent(1); out.push(n); app.toggleEvent(); app.stepEvent(1); out.push(n); app.toggleEvent(); out.push(n);
      return out.join();
    });
    check(thuds === '1,1,2', `thuds: ${thuds}`);
    const thud = await page.evaluate(async () => {
      const rate = 24000;
      const ctx = new OfflineAudioContext(1, rate * 2, rate);
      const f = new (Object.getPrototypeOf(app.music.foley).constructor)(ctx);
      f.out.gain.value = 1;
      for (let k = 0; k < 4; k++) f.thud(0.1 + 0.05 * k);
      const d = (await ctx.startRendering()).getChannelData(0);
      let low = 0; let deep = 0; let all = 0; let peak = 0; let end = 0; // energy under about 120 Hz
      d.forEach((x, i) => { low += (x - low) * 0.031; all += x * x; deep += low * low; peak = Math.max(peak, Math.abs(x)); if (i > 1.7 * rate) end = Math.max(end, Math.abs(x)); });
      return { deep: deep / all, peak, end };
    });
    check(thud.deep > 0.7 && thud.peak > 0.15 && thud.peak < 0.5 && thud.end < 0.001, `thud: ${JSON.stringify(thud)}`);
    await page.click('#music');
    await page.waitForFunction(() => app.music.quick.state === 'suspended');
    clean(page);
    return `${wave.slow.rate.toFixed(0)} to ${wave.fast.rate.toFixed(0)} ticks a second at ${wave.fast.pitch.toFixed(0)} Hz; lens ${wave.lens.toFixed(0)} dB, servo ${wave.servo.toFixed(0)} dB`;
  },

  async 'the options change the picture, on a laptop and on a phone'() {
    for (const phone of [false, true]) {
      const page = await open({ phone });
      const press = (sel) => (phone ? page.tap(sel) : page.click(sel));
      const get = (f) => page.evaluate(f);
      check(await get(() => {
        const shown = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; };
        return ['music', 'open', 'reset', 'save', 'full', 'cut', 'next'].every((id) => shown(document.getElementById(id))) && shown(document.querySelector('footer small')) && document.querySelector('footer small a').href === 'https://arxiv.org/abs/2502.00181';
      }), 'a control or the credit is off the screen');
      await press('#full');
      await page.waitForFunction(() => document.fullscreenElement);
      await press('#full');
      await page.waitForFunction(() => !document.fullscreenElement);
      await press('#open');
      await page.waitForFunction(() => { const e = document.getElementById('options'); return e.getAnimations().length === 0 && e.classList.contains('up'); });
      const seen = await page.evaluate(() => { const b = document.getElementById('options').getBoundingClientRect(); return { b: [b.left, b.top, b.right, b.bottom], w: innerWidth, h: innerHeight, off: app.camera.view?.enabled, focus: document.activeElement.id }; });
      check(seen.b[0] >= 0 && seen.b[1] >= 0 && seen.b[2] <= seen.w + 0.5 && seen.b[3] <= seen.h + 0.5, `options off the screen: ${JSON.stringify(seen)}`);
      check(seen.off && seen.focus === 'close', 'the detector did not make room, or focus was left behind');
      const order = await get(() => [[...document.querySelectorAll('#options section:not([hidden])')].map((s) => s.querySelector('th, h3')?.textContent).slice(0, 10).join(), document.querySelectorAll('#options details:not([open])').length].join());
      check(order === `Event,The Ride,Look From,Show,Cutaway,Volume,Picture,Keyboard,Put MAIA on Your Own Page,Kiosk Mode,3`, `order: ${order}`);
      await press('#exhibit summary');
      check(await get(() => { const b = document.querySelector('#exhibit a.on').getBoundingClientRect(); return b.height > 20 && b.right < innerWidth; }), 'kiosk mode does not unfold');
      await press('#events tr:nth-child(3) button');
      check(await get(() => app.eventIndex === 2 && /Two Photons/.test(document.getElementById('event').textContent)), 'event list');
      await press('#cuts button:nth-child(4)');
      check(await get(() => app.cut === 135 && document.getElementById('cut').value === '135'), 'cutaway');
      await press('#parts label:nth-child(8)');
      check(await get(() => !app.shown[7] && app.detector.uniforms.uShow.value[7] === 0), 'hiding the HCal');
      await press('#none');
      check(await get(() => app.shown.every((s) => !s) && [...document.querySelectorAll('#parts input')].slice(0, 9).every((c) => !c.checked)), 'no detector');
      await press('#all');
      check(await get(() => app.shown.every(Boolean)), 'whole detector');
      await press('#views button:nth-child(5)');
      check(await get(() => { if (app.glide) app.stepGlide(1); app.orbit.update(0); return app.orbit.getDistance() < 3.5; }), 'view of the collision');
      for (const [n, f] of [[1, () => app.lensOn], [2, () => app.light.uFine.value === 1], [3, () => app.light.uHaze.value === 1 && app.studio.dust.visible]]) {
        const before = await get(f);
        await press(`#picture label:nth-child(${n})`);
        check(await get(f) === !before, `picture option ${n}`);
      }
      check(await get(() => { const t = document.getElementById('snippet').value; return t.includes(`src="${location.origin}`) && t.includes('?embed"'); }), 'snippet address');
      await press('#close');
      await page.waitForFunction(() => document.getElementById('options').hidden);
      check(await get(() => !app.options.isOpen && !app.camera.view?.enabled), 'close');
      // Large and careful by default; smaller here, as there is no graphics card.
      check(await get(() => app.stills.short >= 1440 && app.stills.long >= 2880 && app.stills.views === 24 && app.stills.budget < 1000), 'size of a saved picture');
      await get(() => { app.stills = { short: 1000, long: 2200, budget: 1e6, views: 3, most: 3 }; window.stood = app.camera.position.toArray().join(); });
      const [download] = await Promise.all([page.waitForEvent('download'), press('#save')]);
      check(await get(() => (!app.lensOn || app.exposures === 3) && !app.camera.view?.enabled && app.scene.background && app.camera.position.toArray().join() === window.stood), 'the view after a picture');
      check(/^MAIA event 3\.jpg$/.test(download.suggestedFilename()), 'saved picture');
      // The logo and the title are in its corner, and small.
      const file = `data:image/jpeg;base64,${readFileSync(await download.path()).toString('base64')}`;
      const signed = await page.evaluate(async (src) => {
        const pixels = (image, { width, height }) => { const c = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d'); c.drawImage(image, 0, 0, width, height); return c.getImageData(0, 0, width, height); };
        const saved = Object.assign(new Image(), { src }); await saved.decode();
        app.draw(app.lensOn);
        const [a, b] = [pixels(saved, saved), pixels(app.renderer.domElement, saved)];
        let [n, left, right, top] = [0, a.width, 0, a.height];
        for (let i = 0; i < a.data.length; i += 4) {
          const [x, y] = [(i / 4) % a.width, Math.floor(i / 4 / a.width)];
          if (y > a.height * 0.85 && a.data[i] > b.data[i] + 40) { n++; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); }
        }
        return { n, short: Math.min(a.width, a.height), view: app.renderer.domElement.width, same: Math.abs(a.width / a.height - app.renderer.domElement.width / app.renderer.domElement.height) < 0.01, left: left / a.width, right: right / a.width, top: top / a.height };
      }, file);
      check(signed.same && signed.short >= 1000 && signed.view === 160 && signed.n > 1000 && signed.left < 0.1 && signed.right < 0.6 && signed.top > 0.85, `logo and title: ${JSON.stringify(signed)}`);
      // With a share sheet, a phone uses it, and downloads only if it fails; a laptop always downloads.
      await get(() => { Object.assign(app.stills, { short: 500, long: 500 }); });
      const saves = [];
      page.on('download', (d) => saves.push(d.suggestedFilename()));
      await page.evaluate(() => {
        window.shared = [];
        Object.defineProperty(navigator, 'canShare', { value: ({ files }) => files.length === 1 });
        Object.defineProperty(navigator, 'share', { value: async ({ files: [f], ...more }) => {
          shared.push([f.name, f.type, f.size > 2000, Object.keys(more).length]);
          if (window.refuse) throw new DOMException('no', window.refuse);
        } });
      });
      for (const [refuse, sheets, files] of phone ? [['', 1, 0], ['AbortError', 2, 0], ['NotAllowedError', 3, 1]] : [['', 0, 1]]) {
        await page.evaluate((r) => { window.refuse = r; }, refuse);
        await press('#save');
        if (sheets) await page.waitForFunction((n) => shared.length === n && !app.saving, sheets);
        if (files) for (let k = 0; k < 200 && saves.length < files; k++) await page.waitForTimeout(100); else await page.waitForTimeout(300);
        const sent = await page.evaluate(() => shared);
        check(sent.length === sheets && saves.length === files && sent.every((s) => s.join() === 'MAIA event 3.jpg,image/jpeg,true,0'), `share sheet${refuse && `, ${refuse}`}: ${JSON.stringify([sent, saves])}`);
      }
      if (!phone) { // the keys that the buttons name
        await page.keyboard.press('o');
        check(await get(() => app.options.isOpen), 'O opens the options');
        await page.keyboard.press('o');
        await page.waitForFunction(() => document.getElementById('options').hidden);
        const on = await get(() => app.music.on && app.music.playing);
        await page.keyboard.press('m');
        check(await get(() => app.music.playing) === !on, 'M is for the sound');
        await Promise.all([page.waitForEvent('download'), page.keyboard.press('p')]);
      }
      if (phone) { // pulled down by its top
        await press('#open');
        await page.waitForFunction(() => document.getElementById('options').getBoundingClientRect().bottom <= innerHeight + 0.5);
        const cdp = await page.context().newCDPSession(page);
        const y = await get(() => document.querySelector('#options .top').getBoundingClientRect().top + 12);
        const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((v) => ({ x: 195, y: v, id: 0 })) });
        await touch('touchStart', y);
        for (const d of [30, 70, 120]) await touch('touchMove', y + d);
        await page.waitForFunction(() => new DOMMatrix(getComputedStyle(document.getElementById('options')).transform).f > 100); // it follows the finger
        await touch('touchEnd');
        await page.waitForFunction(() => document.getElementById('options').hidden && !app.options.isOpen);
        // It follows the finger to the pixel while nothing else is drawn. A short slow pull
        // lets it back up, and a short quick one sends it down.
        const pull = (ms) => page.evaluate(async (ms) => {
          const sheet = document.getElementById('options');
          app.options.toggle(true);
          while (!sheet.classList.contains('up')) await new Promise(requestAnimationFrame);
          for (const a of sheet.getAnimations()) a.finish();
          const top = sheet.querySelector('.top');
          top.setPointerCapture = () => {};
          const at = (type, y, t) => { const e = new PointerEvent(type, { clientX: 195, clientY: y, isPrimary: true, bubbles: true }); Object.defineProperty(e, 'timeStamp', { value: t }); top.dispatchEvent(e); };
          at('pointerdown', 400, 1000);
          const off = [];
          let drawn = 0;
          const { render } = app.renderer;
          app.renderer.render = () => { drawn++; };
          for (let k = 1; k <= 5; k++) { at('pointermove', 400 + 10 * k, 1000 + ms * k); off.push(new DOMMatrix(getComputedStyle(sheet).transform).f - 10 * k); app.frame(app.last + 16); }
          app.renderer.render = render;
          at('pointerup', 450, 1000 + ms * 5);
          return { off: Math.max(...off.map(Math.abs)), drawn, open: app.options.isOpen, held: app.options.held };
        }, ms);
        const slow = await pull(100);
        check(slow.off < 0.01 && slow.drawn === 0 && slow.open && !slow.held, `a slow pull: ${JSON.stringify(slow)}`);
        const flick = await pull(8);
        check(flick.off < 0.01 && !flick.open, `a flick: ${JSON.stringify(flick)}`);
        await page.waitForFunction(() => document.getElementById('options').hidden);
      }
      clean(page);
    }
  },

  async 'music starts with the first touch, pauses, remembers, and is in tune'() {
    const page = await open();
    await page.evaluate(() => app.music.greet()); // Chrome lets a page play once Playwright has called it, which may be after the start
    check(await page.waitForFunction(() => app.music.playing), 'silent where the browser lets it play');
    // Most browsers want a touch first. This one does not, as Playwright's own calls count as one.
    await page.addInitScript(() => {
      let touched = false;
      for (const type of ['pointerdown', 'keydown']) addEventListener(type, (e) => { touched ||= e.isTrusted; }, true);
      const { resume } = AudioContext.prototype;
      AudioContext.prototype.resume = function () { return touched ? resume.call(this) : new Promise(() => {}); };
      Object.defineProperty(navigator, 'userActivation', { get: () => ({ isActive: touched, hasBeenActive: touched }) });
    });
    await again(page);
    await page.waitForTimeout(1200); // it asks for a second
    const get = () => page.evaluate(() => ({ playing: app.music.playing, state: app.music.ctx?.state ?? 'none', on: document.getElementById('music').getAttribute('aria-pressed'), volume: app.music.volume }));
    let m = await get();
    check(m.state === 'none' && m.on === 'true', `sound before a touch, or shown as off: ${JSON.stringify(m)}`);
    await page.click('#next');
    await page.waitForFunction(() => app.music.ctx?.state === 'running');
    check((await get()).on === 'true', 'the button does not show that it plays');
    await page.click('#open');
    await page.fill('#volume', '80');
    check(await page.evaluate(() => app.music.volume === 0.8), 'volume');
    await page.click('#close');
    await page.click('#music');
    await page.waitForFunction(() => app.music.ctx.state === 'suspended');
    check((await get()).on === 'false', 'the button does not show that it paused');
    await again(page);
    await page.click('#next');
    m = await get();
    check(!m.playing && m.volume === 0.8, `forgot what was chosen: ${JSON.stringify(m)}`);
    await page.click('#music');
    await page.waitForFunction(() => app.music.ctx?.state === 'running');
    // Muted before anything was heard, it stays so.
    await again(page);
    await page.click('#music');
    await page.click('#next');
    m = await get();
    check(!m.playing && m.on === 'false', `played though muted: ${JSON.stringify(m)}`);
    // Listen to two chords: is each one's ninth there, and is nothing clipped?
    const heard = await page.evaluate(async () => {
      const rate = 16000;
      const { random } = Math; // the same performance every time
      let seed = 7;
      Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
      const b = await app.music.render(32, rate).finally(() => { Math.random = random; });
      const d = b.getChannelData(0);
      const power = (midi, from) => { // Goertzel in quarter seconds: wide enough for detuned strings, too wide for the bass
        const n = midi < 36 ? rate : rate / 4;
        const w = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / rate;
        let sum = 0;
        for (let a = from * rate; a < (from + 5) * rate; a += n) {
          let p = 0; let q = 0;
          for (let i = a; i < a + n; i++) { const s = d[i] + 2 * Math.cos(w) * p - q; q = p; p = s; }
          sum += p * p + q * q - 2 * Math.cos(w) * p * q;
        }
        return sum / n;
      };
      const tones = [2, 10].map((root, k) => {
        const pitch = (n) => [24, 36, 48, 60, 72].reduce((s, o) => s + power(o + (n % 12), 10 + 16 * k), 0);
        const inside = [0, 4, 7, 11, 14].map((n) => pitch(root + n));
        const outside = [1, 3, 5, 6, 8, 9, 10].map((n) => pitch(root + n)).sort((x, y) => x - y);
        return Math.min(...inside) / outside[3];
      });
      return { tones, peak: d.reduce((m, x) => Math.max(m, Math.abs(x)), 0) };
    });
    check(heard.tones.every((t) => t > 2) && heard.peak > 0.05 && heard.peak < 0.85, `heard ${JSON.stringify(heard)}`);
    clean(page);
  },

  async 'sound comes back after the page was left'() {
    const page = await open();
    await page.evaluate(() => app.music.greet());
    await page.waitForFunction(() => app.music.sounding);
    await page.evaluate(() => {
      app.run.start();
      window.leave = (away) => { Object.defineProperty(document, 'hidden', { get: () => away, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); };
      window.old = app.music.ctx;
      leave(true);
    });
    await page.waitForFunction(() => app.music.ctx.state === 'suspended' && app.music.quick.state === 'suspended', null, { timeout: 20000 });
    await page.evaluate(() => leave(false));
    await page.waitForFunction(() => app.music.sounding && app.music.foley.out.gain.value > 0, null, { timeout: 20000 });
    // A phone that starts it again only from a touch.
    await page.evaluate(() => {
      window.touched = false;
      const { resume } = AudioContext.prototype;
      AudioContext.prototype.resume = function () { return touched ? resume.call(this) : new Promise(() => {}); };
      Object.defineProperty(navigator, 'userActivation', { get: () => ({ isActive: touched }) });
      addEventListener('pointerdown', () => { touched = true; }, true);
      leave(true);
    });
    await page.waitForFunction(() => app.music.ctx.state === 'suspended' && app.music.quick.state === 'suspended', null, { timeout: 20000 });
    await page.evaluate(() => leave(false));
    await page.waitForTimeout(500);
    check(await page.evaluate(() => !app.music.sounding && app.music.wanted), 'it needed no touch');
    await page.mouse.click(640, 300);
    await page.waitForFunction(() => app.music.sounding, null, { timeout: 20000 });
    check(await page.evaluate(() => app.music.wanted && app.run.on), 'the touch did something else');
    // One that says it plays, but does not.
    await page.evaluate(() => { for (const c of [app.music.ctx, app.music.quick]) { const { currentTime } = c; Object.defineProperty(c, 'currentTime', { get: () => currentTime }); } window.old = app.music.ctx; });
    await page.waitForFunction(() => app.music.stuck, null, { timeout: 20000 });
    check(await page.evaluate(() => app.music.ctx === old), 'made anew without a touch');
    await page.mouse.click(640, 300);
    await page.waitForFunction(() => app.music.ctx !== old && old.state === 'closed' && app.music.sounding && app.music.foley.beam && app.music.foley.out.gain.value > 0, null, { timeout: 20000 });
    // Muted, it stays so, whatever is touched.
    await page.click('#music');
    await page.waitForFunction(() => app.music.ctx.state === 'suspended', null, { timeout: 20000 });
    await page.evaluate(() => { leave(true); leave(false); });
    await page.mouse.click(640, 300);
    await page.waitForTimeout(400);
    check(await page.evaluate(() => app.music.ctx.state === 'suspended' && !app.music.wanted), 'played though muted');
    clean(page);
  },

  async 'the pasted snippet works in another site'() {
    const page = await open();
    const snippet = (await page.inputValue('#snippet')).replace('?embed', '?embed&nolens'); // software drawing is slow enough
    // Another origin, as it will be for whoever pastes it.
    await page.route('http://example.test/**', (r) => r.fulfill({ contentType: 'text/html', body: `<body style="margin:0;height:3000px"><h1>Mine</h1>${snippet}` }));
    await page.goto('http://example.test/');
    const frame = page.frames().find((f) => f.url().includes('?embed')) ?? await page.waitForEvent('framenavigated', (f) => f.url().includes('?embed'));
    await frame.waitForFunction(() => document.body?.dataset.ready, null, { timeout: 60000 });
    await frame.evaluate(() => { app.detector.visible = app.studio.visible = app.lattice.visible = false; }); // as in open(): this is not about pixels
    const seen = await frame.evaluate(() => {
      const shown = (sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; };
      return { logo: shown('.title img'), link: shown('#credit a'), href: document.querySelector('#credit a').href, credit: shown('#credit small') && document.querySelector('#credit small').textContent, full: shown('#bigger'), controls: ['#prev', '#next', '#event', '#cut', '#music', '#open', '#full', '#vr'].some((id) => document.querySelector(id).getClientRects().length) };
    });
    check(seen.logo && seen.link && seen.full && !seen.controls, `embed layout: ${JSON.stringify(seen)}`);
    check(seen.href === 'https://maia.muoncollider.us/' && seen.credit === 'Lawrence Lee (UTK)', 'link or credit');
    // Play, pause and stop, in views of any size.
    for (const [w, h] of [[620, 465], [300, 225], [640, 300]]) {
      await page.evaluate(([w, h]) => { document.querySelector('iframe').style.cssText = `width:${w}px;height:${h}px;border:0`; const b = document.querySelector('iframe').getBoundingClientRect(); scrollTo(0, scrollY + b.bottom - innerHeight + 10); }, [w, h]);
      await frame.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [w, h], { polling: 100 });
      const look = () => frame.evaluate(() => {
        const box = (id) => { const e = document.getElementById(id); return e.getClientRects().length ? e.getBoundingClientRect() : null; };
        const all = ['physics', 'r-play', 'r-end', 'r-head', 'r-formula'].map(box); const low = document.getElementById('credit').getBoundingClientRect().top; const top = document.querySelector('.title').getBoundingClientRect().bottom;
        const fits = all.every((b) => !b || (b.left >= 0 && b.right <= innerWidth && b.top > top && b.bottom <= low + 1));
        const words = all[3] && all[3].left >= all[2].right && document.getElementById('r-formula').scrollWidth <= document.getElementById('r-formula').clientWidth + 1;
        return { there: all.slice(0, 3).map(Boolean).join(), at: [all[0] ?? all[1]].map((b) => `${b.left},${Math.round(b.top)},${b.width}`).join(), fits, words: words !== false, on: app.run.on, playing: app.run.playing, graph: !!box('r-graph') || app.room.some(Boolean) };
      });
      const said = [await look()];
      await frame.click('#physics'); await frame.evaluate(() => app.run.show(1, true)); said.push(await look());
      await frame.click('#r-play'); said.push(await look());
      await frame.click('#r-play'); said.push(await look());
      await frame.click('#r-end'); said.push(await look());
      check(said.every((o) => o.fits && o.words && !o.graph && o.at === said[0].at), `${w} x ${h}: ${JSON.stringify(said)}`);
      check(said.map((o) => `${o.there} ${o.on} ${o.playing}`).join(' | ') === 'true,false,false false false | false,true,true true true | false,true,true true false | false,true,true true true | true,false,false false false', JSON.stringify(said));
    }
    await page.evaluate(() => { document.querySelector('iframe').style.cssText = 'width:100%;max-width:720px;aspect-ratio:4/3;border:0'; });
    await frame.evaluate(() => document.getElementById('physics').click());
    await page.evaluate(() => scrollTo(0, 0));
    const distance = await frame.evaluate(() => app.orbit.getDistance());
    await page.mouse.move(300, 300);
    await page.mouse.wheel(0, 240);
    await page.waitForFunction(() => scrollY > 100);
    near(await frame.evaluate(() => app.orbit.getDistance()), distance, 0.01, 'the wheel moved the camera');
    // Bring the button into view first: Playwright cannot scroll to something in
    // a frame of another site in the headless browser that CI uses.
    await page.evaluate(() => scrollTo(0, 150));
    await frame.click('#bigger');
    await frame.waitForFunction(() => document.fullscreenElement && !document.documentElement.classList.contains('embed'));
    check(await frame.evaluate(() => document.getElementById('open').getBoundingClientRect().width > 0), 'no options in full screen');
    await frame.evaluate(() => document.exitFullscreen());
    await frame.waitForFunction(() => document.documentElement.classList.contains('embed'));
    check(await frame.evaluate(() => app.run.playing && document.getElementById('r-play').getClientRects().length > 0), 'the run did not go on after full screen');
    await page.evaluate(() => scrollTo(0, 2000));
    await frame.waitForFunction(() => !app.onScreen, null, { polling: 200 }); // no animation frames out of view
    clean(page);
  },

  async 'the same build works at the root of a domain, and counts visits only there'() {
    const page = await open();
    const at = new URL(URL_);
    // Cloudflare's script is not run here, or the tests would count as visits.
    const asked = [];
    await page.context().route(/cloudflareinsights/, (r) => { asked.push(r.request().url()); return r.fulfill({ contentType: 'text/javascript', body: 'window.counted = (window.counted ?? 0) + 1;' }); });
    await again(page);
    check(!asked.length && !await page.evaluate(() => document.querySelector('[data-cf-beacon]')), 'a visit is counted away from the live site');
    // The custom domain, served from the files the sub-path server has.
    await page.context().route('https://maia.muoncollider.us/**', async (r) => {
      const u = new URL(r.request().url());
      const res = await fetch(`${at.origin}/ddgeoviztools${u.pathname}`);
      await r.fulfill({ status: res.status, contentType: res.headers.get('content-type') ?? undefined, body: Buffer.from(await res.arrayBuffer()) });
    });
    await page.goto('https://maia.muoncollider.us/', { timeout: 60000 });
    await page.waitForFunction(() => document.body?.dataset.ready, null, { timeout: 60000 });
    check(page.url() === 'https://maia.muoncollider.us/vr/' && await page.evaluate(() => app.events.length === 10), `opened ${page.url()}`);
    const count = async (f) => { await f.waitForFunction(() => window.counted); return f.evaluate(() => [window.counted, document.querySelector('script[data-cf-beacon][type=module]').dataset.cfBeacon.length, JSON.parse(document.querySelector('[data-cf-beacon]').dataset.cfBeacon).token.length].join()); };
    const once = await count(page);
    check(/^1,\d+,32$/.test(once), `counted: ${once}`);
    await settled(page);
    await page.goto('https://maia.muoncollider.us/vr/?embed', { timeout: 60000 });
    check(/^1,/.test(await count(page)), 'an embedded view is not counted');
    clean(page);
    // At a kiosk each person who puts the headset on is one more, without the page being loaded again.
    await settled(page);
    await page.goto('https://maia.muoncollider.us/vr/?kiosk&nolens', { timeout: 60000 });
    await count(page);
    const before = asked.length;
    await page.evaluate(() => { window.stays = true; app.kiosk.welcome(); });
    await page.waitForFunction(() => document.querySelector('iframe')?.contentWindow.counted);
    const extra = await page.evaluate(() => { const w = document.querySelector('iframe').contentWindow; return [w.location.pathname, w.document.referrer, w.counted, window.counted, window.stays].join(); });
    check(extra === '/vr/kiosk-visitor.html,,1,1,true' && asked.length <= before + 1, `a visitor at a kiosk: ${extra}`);
    clean(page);
    // Blocked, as by many browsers, it is not missed.
    await page.context().route(/cloudflareinsights/, (r) => r.abort());
    await again(page);
    check(await page.evaluate(() => app.events.length === 10 && !window.counted), 'the page needs the counter');
  },

  async 'opens again without a network'() {
    const page = await open({ sw: 'allow' });
    // One visit has to be enough.
    await page.waitForFunction(() => document.body.dataset.offline);
    await page.context().setOffline(true);
    await again(page);
    check(await page.evaluate(() => app.events.length === 10 && document.fonts.check('500 21px Inter')), 'incomplete offline copy');
    // The same page with another end of its address, which nobody has opened here before.
    await page.goto(page.url().replace(/\?.*/, '?nolens&kiosk'));
    await page.waitForFunction(() => document.body.dataset.ready && app.kiosk);
    check(await page.evaluate(async () => { await app.gear; return app.input.hands.every((h) => h.real.model); }), 'the controllers are not in the offline copy');
    for (const kiosk of ['?kiosk', '?kiosk=ride']) {
      await page.goto(page.url().replace(/\?.*/, kiosk));
      await page.waitForFunction(() => document.body.dataset.ready && app.kiosk);
    }
  },

  async 'a network that never answers costs one wait, and a new version is kept whole or not at all'() {
    // The same files through a server that can stop answering, or have a new page.
    let how = '';
    let old;
    const front = createServer(async (q, r) => {
      if (how === 'silent' || /assets\/new-/.test(q.url)) return;
      const res = await fetch(new URL(q.url.replace('assets/next-1.js', old), URL_));
      let body = Buffer.from(await res.arrayBuffer());
      if (how && /\/vr\/(\?|$)/.test(q.url)) body = body.toString().replace(/assets\/index-[\w-]+\.js/, (a) => { old = a; return `assets/${how}-1.js`; });
      r.writeHead(res.status, { 'content-type': res.headers.get('content-type') ?? 'text/plain' }).end(body);
    });
    await new Promise((ok) => { front.listen(0, 'localhost', ok); });
    try {
      const page = await open({ sw: 'allow', headset: false, at: `http://localhost:${front.address().port}/ddgeoviztools/vr/` });
      const url = page.url();
      const kept = () => page.evaluate(async () => {
        const urls = (await (await caches.open('maia-vr-1')).keys()).map((r) => r.url);
        const html = await (await caches.match(location.href.split('?')[0])).text();
        return { files: urls.length, old: urls.some((u) => /\/index-[\w-]+\.js$/.test(u)), next: /next-1/.test(html), html: !/new-1/.test(html) && html.match(/assets\/[\w-]+\.\w+/g).every((a) => urls.some((u) => u.endsWith(a))) };
      });
      await page.waitForFunction(() => document.body.dataset.offline);
      const first = await kept();
      check(first.files > 15 && first.html, `after one visit: ${JSON.stringify(first)}`);
      // The new page arrives and its script does not.
      how = 'new';
      const script = page.waitForRequest(/new-1/);
      await page.goto(url, { waitUntil: 'commit' });
      await script;
      await page.waitForTimeout(500);
      const then = await kept();
      check(then.html && then.files === first.files, `half a new version: ${JSON.stringify(then)}`);
      // This one arrives, and takes the place of the other.
      how = 'next';
      await page.goto(url, { timeout: 45000 });
      await page.waitForFunction(() => document.body.dataset.offline, null, { timeout: 45000 });
      const next = await kept();
      check(next.next && next.html && !next.old && next.files === first.files, `a new version: ${JSON.stringify(next)}`);
      how = 'silent';
      await page.goto(url, { timeout: 45000 });
      await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 45000 });
      const r = await page.evaluate(() => ({ page: performance.getEntriesByType('navigation')[0].responseStart, rest: Math.max(...performance.getEntriesByType('resource').filter((e) => !/sw\.js$/.test(e.name)).map((e) => e.responseEnd - e.startTime)) }));
      check(r.page > 3500 && r.page < 7000 && r.rest < 3500, `waits: ${JSON.stringify(r)}`);
      return `${(r.page / 1000).toFixed(1)} s`;
    } finally {
      front.closeAllConnections();
      front.close();
    }
  },

  async 'the app icons are there, whole and of the size they claim'() {
    const page = await open();
    const icons = await page.evaluate(async () => {
      const link = document.querySelector('link[rel=manifest]').href;
      const { icons } = await (await fetch(link)).json();
      const all = icons.map((i) => ({ ...i, src: new URL(i.src, link).href }));
      for (const l of document.querySelectorAll('link[rel~=icon], link[rel=apple-touch-icon]')) all.push({ src: l.href, sizes: l.sizes.value, purpose: l.rel });
      return Promise.all(all.map(async ({ src, sizes, purpose }) => {
        const image = await createImageBitmap(await (await fetch(src)).blob());
        const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
        c.drawImage(image, 0, 0);
        const { data } = c.getImageData(0, 0, image.width, image.height);
        let clear = 0, bright = 0; // bright: outside the circle that every launcher shows
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 255) clear++;
          const [x, y] = [(i / 4) % image.width, Math.floor(i / 4 / image.width)].map((k) => k / image.width - 0.5);
          if (Math.hypot(x, y) > 0.42 && data[i] > 150) bright++;
        }
        return { src, sizes, purpose, real: `${image.width}x${image.height}`, clear, bright: bright / (data.length / 4) };
      }));
    });
    for (const i of icons) check(i.real === i.sizes && !i.clear, JSON.stringify(i));
    const round = icons.filter((i) => i.purpose === 'maskable');
    check(round.length === 2 && round.every((i) => i.bright < 0.004), `cropped: ${JSON.stringify(round)}`);
    check(icons.some((i) => i.purpose === 'apple-touch-icon' && i.sizes === '180x180'), 'an icon for iPhone');
  },

  async 'script time per frame is a small part of 11 ms'() {
    const page = await open({ full: true });
    // An ordinary frame, not one of the 48 after the detector has changed.
    await page.evaluate(() => { app.bake.step = () => {}; });
    await enter(page);
    const r = await page.evaluate(async () => {
      const times = [];
      const render = app.renderer.render;
      let inside = 0;
      app.renderer.render = function (...a) { const s = performance.now(); render.apply(this, a); inside = performance.now() - s; };
      const frame = app.frame;
      app.frame = function (...a) { const s = performance.now(); frame.apply(this, a); times.push([performance.now() - s - inside, inside]); };
      xrd.controllers.left.updateAxes('thumbstick', 0.3, -0.3);
      await t.frames(60);
      const med = (k) => times.map((x) => x[k]).sort((a, b) => a - b)[times.length >> 1];
      return { app: med(0), draw: med(1), calls: app.renderer.info.render.calls };
    });
    check(r.app < 2, `app code ${r.app.toFixed(2)} ms`);
    return `app ${r.app.toFixed(2)} ms, submit ${r.draw.toFixed(2)} ms, ${r.calls} draws for both eyes`;
  },
};

const only = opt('only');
const shard = opt('shard')?.split('/').map(Number); // --shard 1/3: a third of the tests
if (shard && !(shard[0] >= 1 && shard[0] <= shard[1])) throw new Error('--shard wants k/n with 1 ≤ k ≤ n');
// About how long the slow ones take on GitHub's machines, in seconds. The longest start
// first, and each goes to the part that has the least to do so far.
const SLOW = { 'music starts': 67, 'the menu and the histogram are never': 50, 'every panel button': 30, 'script time': 50, 'labels are whole': 45, 'charge is conserved': 45, 'the collision waits': 43, 'shadows are redrawn': 40, 'ten sessions': 39, 'two beams meet': 39, 'a tap pulls': 38, 'the flash never': 37, 'opens closed': 36, 'with nothing sharp': 34, 'along the beam is': 31, 'the tour in a headset': 30, 'the options change': 30, 'the menu clears': 30, 'a thumb works': 29, 'opens again without': 28 };
const cost = (n) => SLOW[Object.keys(SLOW).find((l) => n.startsWith(l))] ?? 16;
const parts = Array.from({ length: shard?.[1] ?? 1 }, () => ({ sum: 0, jobs: [] }));
for (const job of Object.entries(tests).filter(([n]) => !only || n.includes(only)).sort(([a], [b]) => cost(b) - cost(a))) {
  const part = parts.reduce((a, b) => (b.sum < a.sum ? b : a));
  part.sum += cost(job[0]);
  part.jobs.push(job);
}
const queue = parts[shard ? shard[0] - 1 : 0].jobs;
const LIMIT = 150; // s for one test; one that waits for something that never comes fails then
let failed = 0;
const t0 = Date.now();
// Every page draws in software, so more at once than the machine can carry only makes them time out.
await Promise.all(Array.from({ length: Number(opt('workers') ?? 4) }, async () => {
  if (!queue.length) return;
  const browser = await launch();
  for (let job; (job = queue.shift());) {
    const [name, run] = job;
    const s = Date.now();
    const contexts = [];
    let late;
    try {
      const note = await Promise.race([
        here.run({ browser, contexts }, run),
        new Promise((_, no) => { late = setTimeout(no, LIMIT * 1000, new Error(`not done after ${LIMIT} s`)); }),
      ]);
      console.log(`ok    ${name}${note ? ` — ${note}` : ''}  (${((Date.now() - s) / 1000).toFixed(1)} s)`);
    } catch (e) {
      failed++;
      const at = e.stack?.match(/test-vr\.mjs:\d+/g)?.at(e.message.includes('Timeout') ? 0 : -1) ?? '';
      console.log(`FAIL  ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}  ${at}`);
    }
    clearTimeout(late);
    // A finished page would go on drawing and slow the others down.
    await Promise.all(contexts.map((c) => c.close().catch(() => {})));
  }
  await browser.close();
}));
console.log(`\n${failed ? `${failed} failed` : 'all passed'} in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
await server.close();
process.exit(failed ? 1 : 0);
