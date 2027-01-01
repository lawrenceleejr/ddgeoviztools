// Draws the app icon with the page's own detector, light and lens:
//   npx vite build && node scripts/make-icon.mjs
// The solenoid cut open, the tracker in it, the first example event and the beam. The parts
// outside the solenoid are left off, because at the size of a launcher only one
// outline can be read. Two framings: a tight one, and one that survives a round crop.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { writeFile } from 'node:fs/promises';

const LOOK = {
  event: 0, cut: 90, wire: 13, gain: 2, inside: [1.6, 1.6], open: 0.35, haze: 2.2, views: 32,
  from: [13, 11, 15], look: [-0.05, -0.1, 0.1], beam: 1, flash: 1,
  hide: ['yoke', 'hcal', 'ecal', 'nozzle'],
  tint: { solenoid: [1.5, 1.2, 0.95], vertex: 0.5, inner: 0.42, outer: 0.42, beampipe: 0.5 },
  ...JSON.parse(process.env.LOOK ?? '{}'),
};
const out = process.env.OUT ?? 'public/vr/';
const FILES = [ // name, size, framing
  ['app-512.png', 512, 'tight'], ['app-192.png', 192, 'tight'], ['app-180.png', 180, 'tight'], ['app-48.png', 48, 'tight'],
  ['app-mask-512.png', 512, 'round'], ['app-mask-192.png', 192, 'round'],
];
// Fields of view, in degrees.
const FOV = { tight: 16, round: 19.5, ...LOOK.fov };

const server = await preview({ preview: { port: 0 }, logLevel: 'error' });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  page.on('pageerror', (e) => { throw e; });
  await page.goto(`${server.resolvedUrls.local[0]}vr/?lens`);
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 60000 });

  await page.evaluate((o) => {
    const { app } = window;
    const { camera: c, detector, light, shadow } = app;
    app.renderer.setAnimationLoop(null);
    Object.defineProperty(app.labels, 'visible', { get: () => false, set() {} });
    app.lattice.visible = app.studio.dust.visible = app.studio.floor.visible = false;
    app.setCut(o.cut);
    app.eventIndex = o.event;
    app.showCurrent();
    light.uFront.value = 1e9;
    app.frame(app.last + 16);
    app.beams.visible = app.bib.visible = false;
    for (const child of app.bib.children) child.visible = false;

    const at = (id) => app.groups.findIndex((g) => g.id === id);
    for (const id of o.hide) detector.setVisible(at(id), false);
    const tint = detector.uniforms.uTint.value;
    for (const [id, k] of Object.entries(o.tint)) for (let j = 0; j < 3; j++) tint[at(id) * 3 + j] *= k[j] ?? k;

    // Thick, bright tracks and no hits, which are only crumbs at this size.
    for (const child of app.events[o.event].view.children) {
      const { position, aArc, aColor, aHit } = child.geometry.attributes;
      if (aHit || (child.material.transparent && child.material.depthFunc === 6)) child.visible = false;
      if (aArc && !aArc.wide) {
        aArc.wide = true;
        // Nothing outside the magnet: there is nothing left there for it to be in.
        const out = (i) => Math.hypot(position.getX(i), position.getY(i)) > o.inside[0] || position.getZ(i) > o.inside[1];
        const { array } = child.geometry.index;
        for (let i = 0; i < array.length; i += 3) if (out(array[i]) || out(array[i + 1]) || out(array[i + 2])) array.fill(0, i, i + 3);
        child.geometry.index.needsUpdate = true;
        for (let i = 0; i < aArc.count; i++) aArc.setY(i, aArc.getY(i) * o.wire);
        for (let i = 0; i < aColor.array.length; i++) aColor.array[i] *= o.gain;
        aArc.needsUpdate = aColor.needsUpdate = true;
      }
    }

    // The light of the headset version, baked once.
    light.uFine.value = 2;
    light.uSkin.value = app.skin();
    light.uHaze.value = o.haze;
    shadow.setRich(true);
    app.bake.on = true;
    shadow.stale = true;
    shadow.update(app.renderer);
    for (let i = 0; i < 70; i++) app.bake.step(app.renderer, 0.05, false, true);

    app.stills = { short: 1024, long: 1024, budget: 1e6, views: o.views, most: o.views };
    c.clearViewOffset();
    Object.defineProperty(app, 'shift', { get: () => [0, 0] });
    Object.assign(c, { aspect: 1, zoom: 1 });
    c.position.set(...o.from);
    c.lookAt(...o.look);

    window.icon = (fov) => {
      c.fov = fov;
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
      app.focus = c.position.length();
      app.aperture = o.open;
      const canvas = app.still();
      const g = canvas.getContext('2d');
      const n = canvas.width;
      const spot = (z) => {
        const p = c.position.clone().set(0, 0, z).project(c);
        return [(p.x + 1) * n / 2, (1 - p.y) * n / 2];
      };
      const [x, y] = spot(0);
      const unit = n * 14.6 / fov / 100;
      g.globalCompositeOperation = 'lighter';
      // The beam: a needle from each side, thin where it collides.
      for (const z of [-9, 9]) {
        const [ex, ey] = spot(z);
        const a = Math.atan2(ey - y, ex - x);
        const long = Math.hypot(ex - x, ey - y);
        for (const [wide, k] of [[7, 0.10], [3.2, 0.30], [1.3, 0.95]]) {
          const shade = g.createLinearGradient(x, y, ex, ey);
          shade.addColorStop(0, `rgba(214,230,255,${k * o.beam})`);
          shade.addColorStop(0.45, `rgba(200,220,255,${k * o.beam * 0.75})`);
          shade.addColorStop(1, 'rgba(190,212,255,0)');
          g.save();
          g.fillStyle = shade;
          g.filter = `blur(${wide * unit * 0.22}px)`;
          const [s, t] = [Math.sin(a), Math.cos(a)];
          const w0 = 0.16 * wide * unit / 2, w1 = wide * unit / 2;
          g.beginPath();
          g.moveTo(x - s * w0, y + t * w0);
          g.lineTo(x + t * long - s * w1, y + s * long + t * w1);
          g.lineTo(x + t * long + s * w1, y + s * long - t * w1);
          g.lineTo(x + s * w0, y - t * w0);
          g.fill();
          g.restore();
        }
      }
      // The flash where they meet.
      for (const [r, k, tone] of [[30, 0.20, '255,206,150'], [12, 0.45, '255,232,205'], [4.2, 1, '255,252,246']]) {
        const glow = g.createRadialGradient(x, y, 0, x, y, r * unit);
        for (let i = 0; i <= 8; i++) glow.addColorStop(i / 8, `rgba(${tone},${k * o.flash * (Math.exp(-4.5 * (i / 8) ** 2) - Math.exp(-4.5))})`);
        g.fillStyle = glow;
        g.fillRect(0, 0, n, n);
      }
      return canvas;
    };
  }, LOOK);

  for (const kind of ['tight', 'round']) {
    const made = await page.evaluate(([fov, sizes]) => {
      const big = window.icon(fov);
      return sizes.map((size) => {
        let from = big;
        for (let n = big.width; n > size;) { // by halves, so that nothing is skipped
          n = Math.max(size, n >> 1);
          const to = Object.assign(document.createElement('canvas'), { width: n, height: n });
          const g = to.getContext('2d', { alpha: false });
          g.imageSmoothingQuality = 'high';
          g.drawImage(from, 0, 0, n, n);
          from = to;
        }
        return from.toDataURL('image/png').split(',')[1];
      });
    }, [FOV[kind], FILES.filter((f) => f[2] === kind).map((f) => f[1])]);
    for (const [i, [name]] of FILES.filter((f) => f[2] === kind).entries()) await writeFile(out + name, Buffer.from(made[i], 'base64'));
  }
} finally {
  await browser.close();
  await server.close();
}
