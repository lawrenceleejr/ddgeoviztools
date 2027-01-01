// build-vr-model.mjs — turn data/output/*.gltf into one small, exact mesh for
// the headset.
//
//   node scripts/build-vr-model.mjs [--in ../data/output] [--out public/vr] [--info src/vr]
//
// The VTK export is ~1.9 M triangles, but almost all of that is redundancy:
// 256-sided rings, 50–75 identical stacked plates, and staves tiled from 84
// touching boxes. Instead of decimating (which turns thin plates into noise),
// each solid is recognised and rebuilt from its own measured dimensions:
//
//   ring stacks (endcaps)    one solid of revolution + a layer coordinate
//   12-sided barrels         one 12-gon solid + a layer coordinate
//   other rings, cones       their (r, z) profile, revolved
//   sensor staves            one box + a module coordinate
//   disk modules             kept as exported
//
// The glTF holds only the active sheets of the HCal and muon system; the
// space between them (iron in the first, air in the second) is filled in. Layers are drawn by the
// fragment shader from the layer coordinate, so they are anti-aliased
// analytically and cost no triangles.
//
// Everything is cut into 24 sectors of 15° in phi, with section faces at each
// boundary, so a cutaway is a vertex-shader test that always shows solid
// material and never needs `discard`.
//
// Output: detector.bin (gzip: 20 B vertices, then uint32 indices), and detector.json,
// which goes into the page's own script.
// Both are stored as the difference from the one before, and a byte column at a
// time: neighbours are much alike, which makes the file a third of the size.
// Units are metres; z is the beam, y is up.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { ShapeUtils, Vector2 } from 'three';

const argv = process.argv.slice(2);
const opt = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const IN = resolve(opt('in', '../data/output'));
const OUT = resolve(opt('out', 'public/vr'));
const INFO = resolve(opt('info', 'src/vr'));

const SECTORS = 24;
const NONE = 255;
const EXTENT = 6200; // mm; positions are int16 fractions of this
const U_MAX = 128; // layer coordinate range of the uint16 attribute
const TAU = Math.PI * 2;

// Hue follows the Blender palette, held back so the event carries the colour.
const GROUPS = [
  { id: 'beampipe', label: 'Beam Pipe', rgb: [196, 198, 202] },
  { id: 'nozzle', label: 'Nozzles', rgb: [156, 160, 166] },
  { id: 'vertex', label: 'Vertex', rgb: [128, 152, 190] },
  { id: 'inner', label: 'Inner Tracker', rgb: [116, 140, 172] },
  { id: 'outer', label: 'Outer Tracker', rgb: [104, 126, 156] },
  { id: 'solenoid', label: 'Solenoid', rgb: [160, 158, 156] },
  { id: 'ecal', label: 'ECal', rgb: [134, 164, 152] },
  { id: 'hcal', label: 'HCal', rgb: [158, 142, 120] },
  { id: 'yoke', label: 'Muon Detector', rgb: [112, 110, 110] },
];
const G = Object.fromEntries(GROUPS.map((g, i) => [g.id, i]));
const COPPER = [178, 126, 96];
const BCH = [212, 204, 184];
const CLADDING = [156, 160, 166]; // tungsten too

// ── reading ────────────────────────────────────────────────────────────────

function readTriangles(name) {
  const g = JSON.parse(readFileSync(resolve(IN, `${name}.gltf`), 'utf8'));
  const bufs = g.buffers.map((b) => Buffer.from(b.uri.slice(b.uri.indexOf(',') + 1), 'base64'));
  const read = (i) => {
    const a = g.accessors[i];
    const bv = g.bufferViews[a.bufferView];
    const T = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[a.componentType];
    const n = a.count * { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
    const o = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const src = bufs[bv.buffer];
    return new T(src.buffer.slice(src.byteOffset + o, src.byteOffset + o + n * T.BYTES_PER_ELEMENT));
  };
  return g.meshes.flatMap((m) =>
    m.primitives
      .filter((p) => (p.mode ?? 4) === 4)
      .map((p) => {
        const pos = read(p.attributes.POSITION);
        const idx = read(p.indices);
        const tris = [];
        for (let i = 0; i < idx.length; i += 3) {
          tris.push([0, 1, 2].map((k) => [0, 1, 2].map((c) => pos[idx[i + k] * 3 + c])));
        }
        return tris;
      }),
  );
}

const key = (p) => p.slice(0, 3).map((c) => Math.round(c * 1000)).join();

/** Connected components of a triangle list, welded by position. */
function components(tris) {
  const id = new Map();
  const parent = [];
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  const vid = (p) => {
    const k = key(p);
    if (!id.has(k)) { id.set(k, parent.length); parent.push(parent.length); }
    return id.get(k);
  };
  const first = tris.map(([a, b, c]) => {
    const ia = vid(a);
    parent[find(vid(b))] = find(ia);
    parent[find(vid(c))] = find(ia);
    return ia;
  });
  const out = new Map();
  tris.forEach((t, i) => {
    const r = find(first[i]);
    if (!out.has(r)) out.set(r, []);
    out.get(r).push(t);
  });
  return [...out.values()];
}

/** Distinct corners of a few triangles, welded by distance (0.01 mm). */
function corners(tris) {
  const pts = [];
  for (const p of tris.flat()) if (!pts.some((q) => Math.hypot(...sub(p, q)) < 0.01)) pts.push(p);
  return pts;
}

/** A sensor is written as 12 consecutive triangles over 8 corners. */
function modules(tris) {
  if (tris.length % 12) return null;
  const out = [];
  for (let i = 0; i < tris.length; i += 12) {
    const t = tris.slice(i, i + 12);
    const pts = corners(t);
    if (pts.length !== 8) return null;
    out.push({ tris: t, pts });
  }
  return out;
}

/** Ordered closed (r, z) outline of a solid of revolution. */
function profileOf(tris) {
  const pts = [];
  const at = (p) => {
    const r = Math.hypot(p[0], p[1]);
    let i = pts.findIndex((q) => Math.abs(q[0] - r) < 0.015 && Math.abs(q[1] - p[2]) < 0.005);
    if (i < 0) i = pts.push([r, p[2]]) - 1;
    return i;
  };
  // Mesh edges lying in the phi = 0 half plane are exactly the profile edges.
  const on = (p) => p[0] > 0 && Math.abs(p[1]) < 1e-3 * p[0];
  const links = new Map();
  for (const t of tris) {
    for (let k = 0; k < 3; k++) {
      const a = t[k];
      const b = t[(k + 1) % 3];
      if (!on(a) || !on(b)) continue;
      const i = at(a);
      const j = at(b);
      if (i === j) continue;
      if (!links.has(i)) links.set(i, new Set());
      if (!links.has(j)) links.set(j, new Set());
      links.get(i).add(j);
      links.get(j).add(i);
    }
  }
  // Touching solids share an interface edge between two 3-way corners.
  for (const [i, s] of links) {
    for (const j of [...s]) {
      if (s.size === 3 && links.get(j).size === 3) { s.delete(j); links.get(j).delete(i); }
    }
  }
  const loop = [0];
  let prev = -1;
  let cur = 0;
  for (;;) {
    const n = links.get(cur);
    if (n?.size !== 2) throw new Error('profile is not a simple loop');
    const next = [...n].find((q) => q !== prev);
    if (next === 0) break;
    if (loop.length > pts.length) throw new Error('profile does not close');
    loop.push(next);
    prev = cur;
    cur = next;
  }
  if (loop.length !== pts.length) throw new Error('profile has more than one loop');
  const poly = loop.map((i) => pts[i]);
  // Drop collinear points.
  return poly.filter((p, i) => {
    const a = poly[(i + poly.length - 1) % poly.length];
    const b = poly[(i + 1) % poly.length];
    const area = (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0]);
    return Math.abs(area) > 1e-3 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
}

// ── writing ────────────────────────────────────────────────────────────────

const verts = []; // [x,y,z, nx,ny,nz, r,g,b,line, group,sector,neighbour, u, layer]
const index = [];

function vertex(p, n, style, sector, neighbour, u, line) {
  return verts.push([...p, ...n, ...style.rgb, line, style.group, sector, neighbour, u, style.layer ?? 0]) - 1;
}

/**
 * Revolve a closed (r, z) outline. `u` gives the layer coordinate of each
 * outline point; `line` is the fraction of a layer drawn as a dark line.
 * `polygon` builds a flat-sided barrel (r is then the apothem).
 */
function revolve(outline, style, { segments = 72, u = () => 0, line = 0, polygon = 0, whole = false } = {}) {
  const N = polygon ? polygon * 2 : segments;
  if (N % SECTORS) throw new Error('segments must be a multiple of the sector count');
  let area = 0;
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    area += a[0] * b[1] - b[0] * a[1];
  });
  const loop = area > 0 ? outline : [...outline].reverse(); // counter-clockwise in (r, z)
  const stretch = (i) => (polygon && i % 2 === 0 ? 1 / Math.cos(TAU / (2 * polygon)) : 1);
  const place = ([r, z], i) => {
    const phi = (i / N) * TAU;
    return [r * stretch(i) * Math.cos(phi), r * stretch(i) * Math.sin(phi), z];
  };

  for (let e = 0; e < loop.length; e++) {
    const a = loop[e];
    const b = loop[(e + 1) % loop.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const nr = (b[1] - a[1]) / len; // outward normal of a CCW outline
    const nz = -(b[0] - a[0]) / len;
    const l = Math.abs(u(b) - u(a)) > 1e-6 ? line : 0; // no lines on a face along a layer
    for (let s = 0; s < SECTORS; s++) {
      const step = N / SECTORS;
      let last = null;
      for (let k = 0; k <= step; k++) {
        const i = s * step + k;
        // Smooth around a ring, flat across a barrel side (sides start at i even).
        const phi = polygon ? ((Math.floor(s / 2) * 2 + 1) / N) * TAU : (i / N) * TAU;
        const n = [nr * Math.cos(phi), nr * Math.sin(phi), nz];
        const pair = [a, b].map((q) => vertex(place(q, i), n, style, s, NONE, u(q), l));
        if (last) index.push(last[0], pair[0], pair[1], last[0], pair[1], last[1]);
        last = pair;
      }
    }
  }

  if (whole) return; // never cut open

  // Section faces: one per side of every sector boundary.
  const shape = loop.map(([r, z]) => new Vector2(r, z));
  const tris = ShapeUtils.triangulateShape(shape, []);
  for (let s = 0; s < SECTORS; s++) {
    for (const side of [0, 1]) {
      const i = (s + side) * (N / SECTORS);
      const phi = (i / N) * TAU;
      const sign = side ? 1 : -1;
      const n = [-Math.sin(phi) * sign, Math.cos(phi) * sign, 0];
      const nb = (s + (side ? 1 : SECTORS - 1)) % SECTORS;
      const ids = loop.map((q) => vertex(place(q, i), n, style, s, nb, u(q), line));
      for (const t of tris) {
        // Order the corners so the face looks along its normal.
        const [p, q, r] = t.map((k) => verts[ids[k]]);
        const c = cross(sub(q, p), sub(r, p));
        const ok = c[0] * n[0] + c[1] * n[1] + c[2] * n[2] > 0;
        index.push(ids[t[0]], ids[t[ok ? 1 : 2]], ids[t[ok ? 2 : 1]]);
      }
    }
  }
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a); return a.map((c) => c / l); };
const mean = (ps) => [0, 1, 2].map((c) => ps.reduce((s, p) => s + p[c], 0) / ps.length);

/**
 * Edge directions of a box. The 0.05 mm sensors have a noisy thin edge, so it
 * is taken perpendicular to the other two rather than measured.
 */
function boxAxes(pts) {
  // From a corner: 3 edges, 3 face diagonals, 1 body diagonal. Drop those that
  // climb the thin edge; the long edges are then the largest perpendicular pair.
  const all = pts.slice(1).map((p) => sub(p, pts[0])).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const thin = all[0];
  const d = all.filter((v) => Math.abs(dot(v, unit(thin))) < 0.5 * Math.hypot(...thin));
  let best = null;
  for (const a of d) {
    for (const b of d) {
      const area = Math.hypot(...a) * Math.hypot(...b);
      if (a !== b && Math.abs(dot(unit(a), unit(b))) < 1e-3 && (!best || area > best.area)) best = { area, a, b };
    }
  }
  if (!best) throw new Error('box edges are not orthogonal');
  const a = unit(best.a);
  const n = unit(cross(a, unit(best.b)));
  return [n, a, cross(n, a)];
}

/**
 * One box around `pts`, whole in the sector that holds its centre: modules are
 * shown or hidden complete, never sliced.
 */
function box(pts, axes, style, { pitch = 0, line = 0 } = {}) {
  const lo = axes.map((a) => Math.min(...pts.map((p) => dot(p, a))));
  const hi = axes.map((a) => Math.max(...pts.map((p) => dot(p, a))));
  const c = mean(pts);
  const sector = sectorOf(c);
  const long = axes.findIndex((a) => Math.abs(a[2]) > 0.99);
  for (let f = 0; f < 3; f++) {
    const [g, h] = [(f + 1) % 3, (f + 2) % 3];
    for (const side of [0, 1]) {
      const n = axes[f].map((x) => (side ? x : -x));
      const ids = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => {
        const t = [];
        t[f] = side ? hi[f] : lo[f];
        t[g] = i ? hi[g] : lo[g];
        t[h] = j ? hi[h] : lo[h];
        const p = [0, 1, 2].map((k) => axes[0][k] * t[0] + axes[1][k] * t[1] + axes[2][k] * t[2]);
        const u = pitch && long >= 0 ? (t[long] - lo[long]) / pitch : 0;
        return vertex(p, n, style, sector, NONE, u, pitch && f !== long ? line : 0);
      });
      const face = cross(sub(verts[ids[1]], verts[ids[0]]), sub(verts[ids[2]], verts[ids[0]]));
      if (dot(face, n) > 0) index.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
      else index.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
    }
  }
}

const sectorOf = (c) => Math.floor((((Math.atan2(c[1], c[0]) + TAU) % TAU) / TAU) * SECTORS) % SECTORS;

/** One convex module, exactly as exported, with flat faces. */
function solid({ tris, pts }, style) {
  const c = mean(pts);
  const sector = sectorOf(c);
  const ids = new Map();
  for (let [p, q, r] of tris) {
    let n = unit(cross(sub(q, p), sub(r, p)));
    if (dot(n, sub(p, c)) < 0) { n = n.map((x) => -x); [q, r] = [r, q]; }
    for (const a of [p, q, r]) {
      const corner = pts.findIndex((x) => Math.hypot(...sub(a, x)) < 0.01);
      const k = `${corner}|${n.map((x) => Math.round(x * 50)).join()}`;
      if (!ids.has(k)) ids.set(k, vertex(pts[corner], n, style, sector, NONE, 0, 0));
      index.push(ids.get(k));
    }
  }
}

/** Modules in a row along z at the same (x, y) form one stave. */
function staves(list, style) {
  const rows = new Map();
  for (const m of list) {
    const c = mean(m.pts);
    const row = [...rows.values()].find((r) => Math.hypot(r.c[0] - c[0], r.c[1] - c[1]) < 1);
    if (row) row.modules.push(m);
    else rows.set(rows.size, { c, modules: [m] });
  }
  for (const { modules: ms } of rows.values()) {
    const zs = [...new Set(ms.map((m) => Math.round(mean(m.pts)[2] * 10) / 10))].sort((a, b) => a - b);
    const pitch = zs.length > 1 ? (zs.at(-1) - zs[0]) / (zs.length - 1) : 0;
    // Disks also repeat (x, y), at ±z: a stave's modules must touch.
    const length = Math.max(...ms[0].pts.map((p) => p[2])) - Math.min(...ms[0].pts.map((p) => p[2]));
    const longest = Math.max(...ms.flatMap((m) => m.pts.map((p) => p[2] - mean(m.pts)[2]))) * 2;
    if (pitch && pitch < longest * 1.05 + 1 && Math.max(length, longest) > 20) {
      box(ms.flatMap((m) => m.pts), boxAxes(ms[0].pts), style, { pitch, line: 0.05 });
    } else {
      for (const m of ms) solid(m, style);
    }
  }
}

const bounds = (tris) => {
  const b = { r0: Infinity, r1: 0, z0: Infinity, z1: -Infinity };
  for (const p of tris.flat()) {
    const r = Math.hypot(p[0], p[1]);
    b.r0 = Math.min(b.r0, r); b.r1 = Math.max(b.r1, r);
    b.z0 = Math.min(b.z0, p[2]); b.z1 = Math.max(b.z1, p[2]);
  }
  return b;
};

/** Stacked rings → one solid whose bore follows the rings' inner radii. */
function endcap(tris, style, { layers, line }) {
  const rings = components(tris).map(bounds).sort((a, b) => a.z0 - b.z0);
  const z0 = rings[0].z0;
  const z1 = rings.at(-1).z1;
  const r1 = Math.max(...rings.map((r) => r.r1));
  const bore = [];
  rings.forEach((r, i) => {
    if (i && Math.abs(r.r0 - rings[i - 1].r0) > 0.1 && Math.abs(r.r0 - rings[i - 1].r0) > 30) bore.push([rings[i - 1].r0, r.z0]);
    if (!i || Math.abs(r.r0 - bore.at(-1)[0]) > 0.1) bore.push([r.r0, i ? r.z0 : z0]);
  });
  bore.push([rings.at(-1).r0, z1]);
  const pitch = (z1 - z0) / layers;
  revolve([[r1, z0], [r1, z1], ...bore.reverse()], style, { segments: 96, u: (q) => Math.abs(q[1] - (z0 > 0 ? z0 : z1)) / pitch, line });
}

/** Twelve staves of stacked slabs → one flat-sided barrel. */
function barrel(prims, style, { layers, line }) {
  if (prims.length !== 12) throw new Error(`barrel with ${prims.length} sides`);
  let lo = Infinity;
  let hi = 0;
  let z = 0;
  for (const p of prims.flat().flat()) {
    // Distance to the nearest side: sides are centred on 15° + 30° k.
    const phi = Math.atan2(p[1], p[0]);
    const mid = (Math.floor(phi / (TAU / 12) + 1e-6) + 0.5) * (TAU / 12);
    const d = Math.hypot(p[0], p[1]) * Math.cos(Math.min(TAU / 24, Math.abs(phi - mid)));
    lo = Math.min(lo, d); hi = Math.max(hi, d); z = Math.max(z, Math.abs(p[2]));
  }
  revolve([[lo, -z], [hi, -z], [hi, z], [lo, z]], style, { polygon: 12, u: (q) => ((q[0] - lo) / (hi - lo)) * layers, line });
}

function rings(tris, style) {
  for (const c of components(tris)) {
    const p = profileOf(c);
    revolve(p, style, { segments: Math.max(...p.map((q) => q[0])) > 700 ? 72 : 48 });
  }
}

// ── the detector ───────────────────────────────────────────────────────────

const style = (id, rgb) => ({ group: G[id], rgb: rgb ?? GROUPS[G[id]].rgb });

// Line widths: ECal 2.2 mm W in a 5.35 mm layer; HCal 7.5 mm gap in 26.5 mm.
// The muon chambers are
// 1 mm in 436 mm, drawn wider so they can be seen; the rest is air (the
// geometry calls the system YokeBarrel and YokeEndcap), drawn solid.
const CALO = {
  ECalBarrel: [barrel, 'ecal', { layers: 50, line: 0.41 }],
  ECalEndcap: [endcap, 'ecal', { layers: 50, line: 0.41 }],
  HCalBarrel: [barrel, 'hcal', { layers: 74, line: 0.28 }],
  HCalEndcap: [endcap, 'hcal', { layers: 74, line: 0.28 }],
  YokeBarrel: [barrel, 'yoke', { layers: 3, line: 0.03 }],
  YokeEndcap: [endcap, 'yoke', { layers: 5, line: 0.05 }],
};
const TRACKERS = { Vertex: 'vertex', InnerTrackers: 'inner', OuterTrackers: 'outer' };

function build(name, prims) {
  if (CALO[name]) {
    const [fn, id, o] = CALO[name];
    if (fn === barrel) barrel(prims, style(id), o);
    else for (const p of prims) endcap(p, style(id), o);
  } else if (TRACKERS[name]) {
    for (const p of prims) {
      // Lists of modules are sensors; anything else is a support shell or disk.
      const list = modules(p);
      if (list) staves(list, style(TRACKERS[name]));
      else rings(p, style(TRACKERS[name], GROUPS[G[TRACKERS[name]]].rgb.map((c) => Math.round(c * 0.8))));
    }
  } else if (name === 'Solenoid') {
    // Cryostat wall, coil, cryostat wall.
    const b = bounds(prims.flat());
    const r = [...new Set(prims.flat().flat().map((p) => Math.round(Math.hypot(p[0], p[1]) * 10) / 10))].sort((x, y) => x - y);
    if (r.length !== 4) throw new Error(`solenoid with ${r.length} radii`);
    for (let i = 0; i < 3; i++) {
      revolve([[r[i], b.z0], [r[i + 1], b.z0], [r[i + 1], b.z1], [r[i], b.z1]], style('solenoid', i === 1 ? COPPER : undefined));
    }
  } else if (name === 'Beampipe') {
    for (const p of prims) rings(p, style('beampipe'));
  } else if (/^Nozzle/.test(name)) {
    const rgb = name.includes('BCH') ? BCH : name.includes('Cludding') ? CLADDING : undefined;
    // The first metre of the tungsten is wider than what follows, so the sleeves
    // cannot pass it: it goes with the outer layer, whose cone it continues.
    // Layers from the outside in: 0 cladding and tip, 1 polyethylene, 2 core.
    const layer = rgb === CLADDING ? 0 : rgb === BCH ? 1 : 2;
    for (const c of prims.flatMap(components)) {
      const p = profileOf(c);
      const put = (q, l) => revolve(q, { ...style('nozzle', rgb), layer: l }, { segments: 48, whole: true });
      if (layer < 2) { put(p, layer); continue; }
      const step = p.filter((q) => Math.abs(Math.abs(q[1]) - 1000) < 0.01).map((q) => q[0]).sort((a, b) => a - b);
      if (step.length !== 3) throw new Error(`expected a step in the tungsten at 1 m, got radii ${step}`);
      const on = (q) => Math.abs(Math.abs(q[1]) - 1000) < 0.01;
      put(p.filter((q) => (on(q) ? q[0] !== step[1] : Math.abs(q[1]) < 1000)), 0);
      put(p.filter((q) => (on(q) ? q[0] !== step[2] : Math.abs(q[1]) > 1000)), 2);
    }
  } else {
    throw new Error(`${name}: unknown sub-detector — add it to build-vr-model.mjs`);
  }
}

const names = readdirSync(IN).filter((f) => f.endsWith('.gltf')).map((f) => basename(f, '.gltf')).sort();
if (!names.length) throw new Error(`no .gltf files in ${IN}`);
let source = 0;
for (const name of names) {
  const prims = readTriangles(name);
  const n = prims.reduce((s, p) => s + p.length, 0);
  const before = index.length;
  try { build(name, prims); } catch (e) { throw new Error(`${name}: ${e.message}`); }
  source += n;
  console.log(`${name.padEnd(22)} ${String(n).padStart(8)} → ${String((index.length - before) / 3).padStart(6)} triangles`);
}

// ── pieces ─────────────────────────────────────────────────────────────────
// So that the tour can take the detector apart, each vertex says which piece
// it moves with: 0 the barrel, 1 the −z end, 2 the +z end, 3… the barrel
// layers of a tracker, inside out. A nozzle has 1 and 2 for its outer layer,
// 3 and 4 for the next, 5 and 6 for its core. It shares a byte with the sector.
const LAYERS = { vertex: [40, 62, 88], inner: [240, 450], outer: [1000, 1320] }; // radii between them, mm
{
  const parent = verts.map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let i = 0; i < index.length; i += 3) for (const k of [1, 2]) parent[find(index[i + k])] = find(index[i]);
  const seen = new Map();
  verts.forEach((v, i) => {
    const k = `${v[10]}|${key(v)}`;
    if (seen.has(k)) parent[find(i)] = find(seen.get(k)); else seen.set(k, i);
  });
  const solids = new Map();
  verts.forEach((v, i) => {
    const r = find(i);
    const b = solids.get(r) ?? { z0: Infinity, z1: -Infinity, r0: Infinity };
    solids.set(r, { z0: Math.min(b.z0, v[2]), z1: Math.max(b.z1, v[2]), r0: Math.min(b.r0, Math.hypot(v[0], v[1])) });
  });
  verts.forEach((v, i) => {
    const { z0, z1, r0 } = solids.get(find(i));
    const cuts = LAYERS[GROUPS[v[10]].id];
    const piece = v[10] === G.nozzle ? (v[2] < 0 ? 1 : 2) + 2 * v[14] : z1 <= 0 ? 1 : z0 >= 0 ? 2 : cuts ? 3 + cuts.filter((c) => r0 > c).length : 0;
    v[11] += 32 * piece;
  });
}

const STRIDE = 20; // x y z and the layer coordinate, 16 bits each; then 12 single bytes
const n = verts.length;
const bin = Buffer.alloc(n * STRIDE + index.length * 4);
const i16 = (v) => {
  if (Math.abs(v) > EXTENT) throw new Error(`coordinate ${v} mm is outside ±${EXTENT}`);
  return Math.round((v / EXTENT) * 32767);
};
let was = Array(16).fill(0);
verts.forEach((v, i) => {
  const row = [...v.slice(0, 3).map(i16), Math.round((v[13] / U_MAX) * 65535),
    ...v.slice(3, 6).map((x) => Math.round(x * 127)), 0, ...v.slice(6, 9), Math.round(v[9] * 255), ...v.slice(10, 13), 0];
  if (Math.max(...row) > 65535 || Math.max(...row.slice(4)) > 255) throw new Error(`vertex ${i} does not fit: ${row}`);
  row.forEach((x, c) => {
    const d = x - was[c];
    if (c < 4) { bin[2 * c * n + i] = d; bin[(2 * c + 1) * n + i] = d >> 8; } else bin[(c + 4) * n + i] = d;
  });
  was = row;
});
index.forEach((v, i) => {
  const d = v - (i && index[i - 1]);
  for (let c = 0; c < 4; c++) bin[n * STRIDE + c * index.length + i] = d >> (8 * c);
});

mkdirSync(OUT, { recursive: true });
const packed = gzipSync(bin, { level: 9 });
writeFileSync(resolve(OUT, 'detector.bin'), packed);
writeFileSync(resolve(INFO, 'detector.json'), `${JSON.stringify({
  version: createHash('sha256').update(bin).digest('hex').slice(0, 12),
  bytes: packed.length, vertices: n, indices: index.length, stride: STRIDE,
  extent: EXTENT / 1000, uMax: U_MAX, sectors: SECTORS,
  groups: GROUPS.map(({ id, label, rgb }) => ({ id, label, rgb })),
}, null, 1)}\n`);
console.log(`\n${source} → ${index.length / 3} triangles, ${n} vertices, ${(packed.length / 1e3).toFixed(0)} kB`);
