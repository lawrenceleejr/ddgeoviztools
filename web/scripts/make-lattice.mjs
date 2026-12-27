// Final-focus magnets for the space around MAIA, from a MAD-X TWISS table.
//   node scripts/make-lattice.mjs <MINT>/mint/lattice_data/twiss_IR_v09.outx
// The table is the 10 TeV interaction region v09 shipped with MINT
// (https://github.com/jchoi55/MINT, MIT licence, © 2026 Matheus Hostert).
import { readFileSync, writeFileSync } from 'node:fs';

const EMITTANCE = 25e-6 / (5e3 / 0.105); // m rad: 25 µm normalised, 5 TeV muons (as in MINT)
const lines = readFileSync(process.argv[2], 'utf8').split('\n');
const cols = lines.find((l) => l.startsWith('*')).trim().split(/\s+/).slice(1);
const rows = lines.filter((l) => l.trim() && !/^[@*$]/.test(l))
  .map((l) => Object.fromEntries(l.trim().split(/\s+/).map((v, i) => [cols[i], v.startsWith('"') ? v.slice(1, -1) : Number(v)])));
const ip = rows.find((r) => r.NAME === 'IP1').S;
const round = (x) => Math.round(x * 1000) / 1000;
const magnets = rows
  .filter((r) => r.L > 0 && r.KEYWORD !== 'DRIFT' && r.S > ip && r.S - ip < 80)
  .map((r) => ({
    name: r.NAME,
    kind: r.KEYWORD === 'SBEND' ? 'bend' : r.K1L > 0 ? 'focus' : 'defocus',
    z: [round(r.S - ip - r.L / 2), round(r.S - ip + r.L / 2)], // the table gives centres
    beam: round(5 * Math.sqrt(EMITTANCE * Math.max(r.BETX, r.BETY))), // 5 σ, m
  }));
writeFileSync(new URL('../src/vr/lattice.json', import.meta.url), `[\n${magnets.map((m) => `  ${JSON.stringify(m)}`).join(',\n')}\n]\n`);
console.table(magnets);
