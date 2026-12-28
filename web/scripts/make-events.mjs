// Writes the ten example events. They are illustrations from a small seeded
// generator, not physics simulation: helices in a uniform field, and showers
// drawn from textbook profiles, placed in MAIA's real dimensions.
//   node scripts/make-events.mjs
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../public/vr/events/', import.meta.url));
const B = 5; // T
// mm, from data/output/*.gltf. Barrels are 12-sided: inner radii are taken at
// the corners and outer radii at the flats, so every hit is inside its layer.
const CALO = { r: 1925, z: 2310 };
const VOLUMES = [
  ['ECalBarrelHits', 1925, 2122, 0, 2305], ['ECalEndcapHits', 320, 2050, 2310, 2572],
  ['HCalBarrelHits', 2205, 4080, 0, 2572], ['HCalEndcapHits', 380, 3970, 2580, 4535],
  ['MuonHits', 4320, 5450, 0, 4595], ['MuonHits', 560, 5690, 4610, 5955],
];
const volume = ([x, y, z]) => {
  const r = Math.hypot(x, y);
  return VOLUMES.find(([, r0, r1, z0, z1]) => r > r0 && r < r1 && Math.abs(z) >= z0 && Math.abs(z) < z1)?.[0];
};

let seed;
const rand = () => { // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + (b - a) * rand();
const expo = (mean) => -mean * Math.log(1 - rand());
const gauss = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
const gamma = (n) => { let s = 0; for (let i = 0; i < n; i++) s += expo(1); return s; };
const pick = (table) => { let u = rand(); for (const [v, w] of table) { u -= w; if (u < 0) return v; } return table[0][0]; };
const round = (x, k = 10) => Math.round(x * k) / k;
const unit = (v) => { const n = Math.hypot(...v); return v.map((x) => x / n); };
const dir = (eta, deg) => { const f = (deg * Math.PI) / 180; const t = 1 / Math.cosh(eta); return [t * Math.cos(f), t * Math.sin(f), Math.tanh(eta)]; };
const across = (d) => { // two directions at right angles to d
  const a = unit(Math.abs(d[2]) < 0.9 ? [-d[1], d[0], 0] : [0, -d[2], d[1]]);
  return [a, [d[1] * a[2] - d[2] * a[1], d[2] * a[0] - d[0] * a[2], d[0] * a[1] - d[1] * a[0]]];
};

class Event {
  constructor(description, process) { this.description = description; this.process = process; this.tracks = []; this.neutrals = []; this.cells = new Map(); }

  deposit(p, e, cell) {
    const where = volume(p);
    if (!where || e <= 0) return;
    const at = p.map((x) => (Math.floor(x / cell) + 0.5) * cell);
    const q = volume(at) === where ? at : p;
    const key = `${where} ${q.map((x) => Math.round(x)).join(' ')}`;
    const c = this.cells.get(key) ?? { collection: where, position: q, energy: 0 };
    c.energy += e;
    this.cells.set(key, c);
  }

  /** kind: e, mu, h (charged), g (photon), n (neutral hadron) */
  add(kind, p, d) {
    const q = kind === 'g' || kind === 'n' ? 0 : rand() < 0.5 ? 1 : -1;
    return this.addCharged(kind, p, d, q);
  }

  addCharged(kind, p, d, q) {
    const end = q ? this.helix(kind, p, d, q) : this.straight(kind, p, d);
    if (!end) return;
    if (kind === 'mu') this.muon(end.at, end.d);
    else if (kind === 'e' || kind === 'g') this.electromagnetic(end.at, end.d, p);
    else this.hadronic(end.at, end.d, p, q);
  }

  straight(kind, p, d) {
    const s = Math.min(CALO.r / Math.hypot(d[0], d[1]), CALO.z / Math.abs(d[2]));
    const at = d.map((x) => x * s);
    this.neutrals.push({ vertex: [0, 0, 0], end_vertex: at.map((x) => round(x)), momentum_gev: d.map((x) => round(x * p, 1000)), pdg: kind === 'g' ? 22 : 130, charge: 0, status: 1 });
    return { at, d };
  }

  helix(kind, p, d, q) {
    const pdg = { e: -11, mu: -13, h: 211 }[kind] * q;
    const pt = Math.hypot(d[0], d[1]);
    const slope = d[2] / pt;
    let phi = Math.atan2(d[1], d[0]);
    let R = (p * pt * 1000) / (0.3 * B); // mm
    const at = [0, 0, 0];
    const points = [[0, 0, 0]];
    let turned = 0;
    let end = null;
    while (turned < 2 * Math.PI * 5) {
      const step = Math.min(45, R * 0.12);
      const turn = step / R;
      phi -= (q * turn) / 2;
      at[0] += step * Math.cos(phi);
      at[1] += step * Math.sin(phi);
      at[2] += step * slope;
      phi -= (q * turn) / 2;
      turned += turn;
      R *= 1 - 2e-6 * step * Math.min(20, 400 / R + 0.02); // loses energy in the silicon
      points.push(at.map((x) => round(x)));
      if (Math.hypot(at[0], at[1]) > CALO.r || Math.abs(at[2]) > CALO.z) { end = { at: [...at], d: unit([Math.cos(phi), Math.sin(phi), slope]) }; break; }
    }
    this.tracks.push({ charge: q, momentum_gev: round(p, 1000), pdg, points });
    return end;
  }

  electromagnetic(at, d, e) {
    const [a, b] = across(d);
    const n = Math.round(20 + 14 * Math.log2(1 + e));
    for (let i = 0; i < n; i++) {
      const depth = gamma(4) * (11 + 1.2 * Math.log(1 + e));
      const r = expo(11) * (0.6 + depth / 120);
      const f = 2 * Math.PI * rand();
      this.deposit(at.map((x, k) => x + d[k] * (4 + depth) + r * (a[k] * Math.cos(f) + b[k] * Math.sin(f))), e / n, 20);
    }
  }

  hadronic(at, d, e, charge) {
    const [a, b] = across(d);
    const start = expo(270);
    if (charge) for (let s = 15; s < start; s += 70) this.deposit(at.map((x, k) => x + d[k] * s), 0.03, 20);
    const n = Math.round(14 + 12 * Math.log2(1 + e));
    const seen = e * Math.max(0.5, 1 + (0.5 / Math.sqrt(e)) * gauss());
    for (let i = 0; i < n; i++) {
      const depth = gamma(2) * (120 + 22 * Math.log(1 + e));
      const r = expo(55) * (0.5 + depth / 500);
      const f = 2 * Math.PI * rand();
      this.deposit(at.map((x, k) => x + d[k] * (start + depth) + r * (a[k] * Math.cos(f) + b[k] * Math.sin(f))), seen / n, 60);
    }
  }

  muon(at, d) {
    for (let s = 15; s < 9000; s += 130) this.deposit(at.map((x, k) => x + d[k] * s), between(0.03, 0.09), 30);
  }

  /** Splits a jet's energy among particles with a small momentum across it. */
  jet(e, axis) {
    const [a, b] = across(axis);
    for (let left = e; left > 0.4;) {
      const p = Math.min(left, Math.max(0.35, left * (1 - (1 - rand()) ** (1 / 3.2))));
      left -= p;
      const kt = Math.min(0.42 * Math.sqrt(gamma(1)), p * 0.6);
      const f = 2 * Math.PI * rand();
      const d = unit(axis.map((x, k) => x * p + kt * (a[k] * Math.cos(f) + b[k] * Math.sin(f))));
      this.add(pick([['h', 0.6], ['g', 0.27], ['n', 0.1], ['e', 0.03]]), p, d);
    }
  }

  soft(n) {
    for (let i = 0; i < n; i++) {
      const eta = between(-1.3, 1.3);
      const pt = 0.16 + expo(0.28);
      this.add(pick([['h', 0.85], ['g', 0.15]]), pt * Math.cosh(eta), dir(eta, between(0, 360)));
    }
  }

  json(i) {
    return {
      event_number: i, run_number: 1, description: this.description, process: this.process, // one that could make it: src/vr/quanta.js
      tracks: this.tracks,
      calo_hits: [...this.cells.values()].filter((c) => c.energy > 0.004)
        .map((c) => ({ collection: c.collection, position: c.position.map((x) => round(x)), energy_gev: round(c.energy, 1e5) })),
      mc_particles: this.neutrals,
    };
  }
}

const EVENTS = [
  ['Four jets', 'WW>HH>bbbb', (e) => { e.jet(72, dir(0.25, 58)); e.jet(55, dir(-0.55, 128)); e.jet(64, dir(-0.2, 236)); e.jet(58, dir(0.6, 318)); e.soft(2); }],
  ['Two jets', 'aa>qq', (e) => { e.jet(125, dir(0.35, 72)); e.jet(125, dir(-0.35, 252)); e.soft(3); }],
  ['Two photons', 'WW>H>aa', (e) => { e.add('g', 68, dir(0.4, 40)); e.add('g', 57, dir(-0.7, 215)); }],
  ['Two muons', 'WW>Z>mumu', (e) => { e.addCharged('mu', 48, dir(0.5, 35), 1); e.addCharged('mu', 45, dir(-0.45, 218), -1); }],
  ['Two electrons, two muons', 'WW>H>ZZ>eemumu', (e) => { e.addCharged('e', 38, dir(0.2, 62), 1); e.addCharged('e', 24, dir(-0.8, 150), -1); e.addCharged('mu', 31, dir(0.7, 285), 1); e.addCharged('mu', 12, dir(-0.3, 20), -1); }],
  ['Three jets', 'aa>qqg', (e) => { e.jet(110, dir(0.1, 50)); e.jet(80, dir(0.5, 182)); e.jet(60, dir(-0.7, 278)); e.soft(3); }],
  ['A muon and two jets', 'aa>WW>munuqq', (e) => { e.addCharged('mu', 52, dir(0.3, 80), -1); e.jet(61, dir(-0.6, 195)); e.jet(44, dir(0.2, 262)); e.soft(2); }],
  ['Two electrons', 'aa>ee', (e) => { e.addCharged('e', 62, dir(-0.35, 48), 1); e.addCharged('e', 58, dir(0.45, 230), -1); }],
  ['Two 400 GeV jets', 'WW>bb', (e) => { e.jet(400, dir(-0.25, 45)); e.jet(400, dir(0.25, 225)); }],
  ['Soft particles', 'aa>pipi', (e) => { e.soft(34); }],
];

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/^event_\d{4}\.json$/.test(f)) unlinkSync(OUT + f);
EVENTS.forEach(([name, process, fill], i) => {
  seed = 1000 + 17 * i;
  const e = new Event(name, process);
  fill(e);
  const json = e.json(i);
  writeFileSync(`${OUT}event_${String(i).padStart(4, '0')}.json`, JSON.stringify(json));
  const sum = json.calo_hits.reduce((s, h) => s + h.energy_gev, 0);
  console.log(`${name.padEnd(26)} ${String(json.tracks.length).padStart(3)} tracks ${String(json.calo_hits.length).padStart(5)} hits ${sum.toFixed(0).padStart(4)} GeV  max ${Math.max(...json.calo_hits.map((h) => h.energy_gev)).toFixed(1)}  loops ${json.tracks.filter((t) => t.points.length > 120).length}  ${(JSON.stringify(json).length / 1024) | 0} kB`);
});
