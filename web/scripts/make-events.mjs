// Writes the ten example events. They are illustrations, not physics simulation:
// see src/vr/generate.js.
//   node scripts/make-events.mjs
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Event, dir, seedWith } from '../src/vr/generate.js';

const OUT = fileURLToPath(new URL('../public/vr/events/', import.meta.url));

const EVENTS = [
  ['Four Jets', 'WW>HH>bbbb', (e) => { e.jet(72, dir(0.25, 58)); e.jet(55, dir(-0.55, 128)); e.jet(64, dir(-0.2, 236)); e.jet(58, dir(0.6, 318)); e.soft(2); }],
  ['Two Jets', 'aa>qq', (e) => { e.jet(125, dir(0.35, 72)); e.jet(125, dir(-0.35, 252)); e.soft(3); }],
  ['Two Photons', 'WW>H>aa', (e) => { /* 125 GeV; 108 GeV to the side, as is usual when W bosons fuse, and so both can be seen in the ride */ e.add('g', 90.4, dir(-0.7, 12)); e.add('g', 75.3, dir(0.7, 82)); }],
  ['Two Muons', 'WW>Z>mumu', (e) => { e.addCharged('mu', 48, dir(0.5, 35), 1); e.addCharged('mu', 45, dir(-0.45, 218), -1); }],
  ['Two Electrons, Two Muons', 'WW>H>ZZ>eemumu', (e) => { /* masses of 91, 24 and 125 GeV */ e.addCharged('e', 48, dir(0.2, 62), 1); e.addCharged('e', 50, dir(0.6, 250), -1); e.addCharged('mu', 31, dir(0.7, 320), 1); e.addCharged('mu', 12, dir(-0.3, 20), -1); }],
  ['Three Jets', 'aa>qqg', (e) => { e.jet(110, dir(0.1, 50)); e.jet(80, dir(0.5, 182)); e.jet(60, dir(-0.7, 278)); e.soft(3); }],
  ['A Muon and Two Jets', 'aa>WW>munuqq', (e) => { e.addCharged('mu', 52, dir(0.3, 80), -1); e.jet(61, dir(-0.6, 195)); e.jet(44, dir(0.2, 262)); e.soft(2); }],
  ['Two Electrons', 'aa>ee', (e) => { e.addCharged('e', 62, dir(-0.35, 48), 1); e.addCharged('e', 58, dir(0.45, 230), -1); }],
  ['Two 400 GeV Jets', 'WW>bb', (e) => { e.jet(400, dir(-0.25, 45)); e.jet(400, dir(0.25, 225)); }],
  ['Soft Particles', 'aa>pipi', (e) => { e.soft(34); }],
];

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/^event_\d{4}\.json$/.test(f)) unlinkSync(OUT + f);
EVENTS.forEach(([name, process, fill], i) => {
  seedWith(1000 + 17 * i);
  const e = new Event(name, process);
  fill(e);
  const json = e.json(i);
  writeFileSync(`${OUT}event_${String(i).padStart(4, '0')}.json`, JSON.stringify(json));
  const sum = json.calo_hits.reduce((s, h) => s + h.energy_gev, 0);
  console.log(`${name.padEnd(26)} ${String(json.tracks.length).padStart(3)} tracks ${String(json.calo_hits.length).padStart(5)} hits ${sum.toFixed(0).padStart(4)} GeV  max ${Math.max(...json.calo_hits.map((h) => h.energy_gev)).toFixed(1)}  loops ${json.tracks.filter((t) => t.points.length > 120).length}  ${(JSON.stringify(json).length / 1024) | 0} kB`);
});
