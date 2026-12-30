// The collision itself, far smaller than anything a detector resolves: the muons, what
// they exchange, and what comes of it. A Feynman diagram in three dimensions, in the
// detector's directions, that draws itself as the particles move.
//
// Each process is one way to get what an example event shows. The events are
// illustrations, so nobody can say what happened in them.
import {
  BackSide, CustomBlending, OneFactor, BufferAttribute, BufferGeometry, CanvasTexture, Group, IcosahedronGeometry, InstancedBufferAttribute,
  InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, ShaderMaterial, SphereGeometry, Vector3,
} from 'three';
import { light, LIGHT } from './light.js';

// symbol, sign above it, bar over it, tint
const TINT = { rose: [0.86, 0.50, 0.33], steel: [0.36, 0.50, 0.74], silver: [0.62, 0.61, 0.58], gold: [0.90, 0.62, 0.27], pearl: [0.86, 0.82, 0.74], sage: [0.45, 0.58, 0.47] };
export const PARTICLES = {
  'mu-': ['μ', '−', 0, 'steel'], 'mu+': ['μ', '+', 0, 'rose'],
  nu: ['ν', '', 0, 'silver'], nubar: ['ν', '', 1, 'silver'],
  'e-': ['e', '−', 0, 'steel'], 'e+': ['e', '+', 0, 'rose'],
  q: ['q', '', 0, 'sage'], qbar: ['q', '', 1, 'sage'],
  b: ['b', '', 0, 'sage'], bbar: ['b', '', 1, 'sage'], t: ['t', '', 0, 'sage'], tbar: ['t', '', 1, 'sage'],
  f: ['f', '', 0, 'steel'], fbar: ['f', '', 1, 'rose'],
  'pi-': ['π', '−', 0, 'steel'], 'pi+': ['π', '+', 0, 'rose'],
  'W-': ['W', '−', 0, 'pearl'], 'W+': ['W', '+', 0, 'pearl'], W: ['W', '', 0, 'pearl'], Z: ['Z', '', 0, 'pearl'],
  a: ['γ', '', 0, 'gold'], g: ['g', '', 0, 'sage'], H: ['H', '', 0, 'gold'],
  'X-': ['χ', '−', 0, 'steel'], 'X+': ['χ', '+', 0, 'rose'], X0: ['χ', '0', 0, 'pearl'],
};
// The names in the histogram of a physics run (histogram.js): 2 is a tilde.
const NAMES = { W: ['W', '', 0], mu: ['μ', '', 0], 'W~': ['W', '', 2], 'H~': ['H', '', 2] };
const KIND = { a: 1, 'W-': 1, 'W+': 1, W: 1, Z: 1, g: 2, H: 3, X0: 3 };
const ANTI = new Set(['mu+', 'e+', 'nubar', 'qbar', 'bbar', 'tbar', 'fbar', 'X+']);

const FUSED = 1.95; // s, when the two halves meet
const A = [0, -0.62, -1.0];
const B = [0, -0.78, 1.0];
const HUB = [0, -0.12, 0];

/** The beams. Each muon gives off `w` and goes on, as itself or as a neutrino. */
function beams(give, to = [HUB, HUB]) {
  const w = give === 'W';
  return [
    ['mu-', [0, -0.80, -2.9], A, 0, 1.05, { in: 1 }], ['mu+', [0, -0.95, 2.9], B, 0, 1.05, { in: 1 }],
    [w ? 'nu' : 'mu-', A, [0.7, -1.22, 2.0], 1.05, 2.6, { out: 1 }], [w ? 'nubar' : 'mu+', B, [-0.7, -1.3, -2.0], 1.05, 2.6, { out: 1 }],
    [w ? 'W-' : 'a', A, to[0], 1.05, FUSED], [w ? 'W+' : 'a', B, to[1], 1.05, FUSED],
  ];
}
const D = [0, 0.52, 0]; // where what they make decays
const pair = (x, y, at = D, t = 2.65, wide = 1) => [
  [x, at, [0.4 * wide, 1.85, at[2] - 1.05 * wide], t, t + 1.3, { out: 1 }], [y, at, [-0.4 * wide, 1.85, at[2] + 1.05 * wide], t, t + 1.3, { out: 1 }],
];
const F1 = [0, 0.08, -0.46];
const F2 = [0, 0.08, 0.46];
const swap = (what, x, y) => [
  [what, F2, F1, FUSED, FUSED + 0.35], // the line runs on from the antiparticle to the particle
  [x, F1, [0.45, 1.8, -1.25], FUSED + 0.1, 3.5, { out: 1 }], [y, F2, [-0.45, 1.8, 1.25], FUSED + 0.1, 3.5, { out: 1 }],
];
const H1 = [0.1, 0.72, -0.62];
const H2 = [-0.1, 0.72, 0.62];
const fork = (at, x, y, t, s) => [
  [x, at, [0.55, 1.75, at[2] + s * 0.85], t, t + 1.1, { out: 1 }], [y, at, [-0.45, 1.95, at[2] - s * 0.12], t, t + 1.1, { out: 1 }],
];

const C1 = [0.16, 0.98, -0.72];
const C2 = [-0.16, 0.98, 0.72];
/** Two charged partners of a WIMP, each of which becomes the WIMP and a soft pion. */
const partners = [
  ['mu-', [0, -0.8, -2.9], HUB, 0, FUSED, { in: 1 }], ['mu+', [0, -0.8, 2.9], HUB, 0, FUSED, { in: 1 }], ['Z', HUB, [0, 0.36, 0], FUSED, 2.55],
  ['X-', [0, 0.36, 0], C1, 2.55, 3.1], ['X+', [0, 0.36, 0], C2, 2.55, 3.1],
  ['X0', C1, [0.5, 1.85, -1.75], 3.1, 4.3, { out: 1 }], ['pi-', C1, [-0.2, 1.75, -0.62], 3.1, 4.3, { out: 1 }],
  ['X0', C2, [-0.5, 1.85, 1.75], 3.1, 4.3, { out: 1 }], ['pi+', C2, [0.2, 1.75, 0.62], 3.1, 4.3, { out: 1 }],
];
const M1 = [0, 0.26, 0];
const M2 = [0, -0.5, 0];
const T1 = [0.12, 0.72, -0.86];
const T2 = [-0.12, 0.72, 0.86];

export const PROCESSES = {
  'WW>HH>bbbb': {
    name: 'Two Higgs bosons', formula: 'W+ W- > H H > b bbar b bbar',
    text: 'Each muon gives off a W boson. The two make a pair of Higgs bosons, and each of those decays to a b quark and its antiquark. The four quarks become four jets.',
    legs: [...beams('W'), ['H', HUB, H1, FUSED, 2.8], ['H', HUB, H2, FUSED, 2.8], ...fork(H1, 'b', 'bbar', 2.8, -1), ...fork(H2, 'b', 'bbar', 2.8, 1)],
  },
  'aa>qq': {
    name: 'Light makes matter', formula: 'a a > q qbar',
    text: 'Each muon gives off a photon. The photons exchange a quark, and a quark and an antiquark fly out. Each becomes a jet.',
    legs: [...beams('a', [F1, F2]), ...swap('q', 'q', 'qbar')],
  },
  'WW>H>aa': {
    name: 'A Higgs boson to two photons', formula: 'W+ W- > H > a a',
    text: 'Two W bosons fuse into a Higgs boson. It cannot turn into light directly. For a moment it becomes a loop of W bosons, and the loop gives off two photons.',
    legs: [...beams('W'), ['H', HUB, [0, 0.42, 0], FUSED, 2.55],
      ['W', [0, 0.42, 0], [0, 0.95, -0.38], 2.55, 2.95, { quiet: 1 }], ['W', [0, 0.42, 0], [0, 0.95, 0.38], 2.55, 2.95], ['W', [0, 0.95, -0.38], [0, 0.95, 0.38], 2.8, 3.1, { quiet: 1 }],
      ['a', [0, 0.95, -0.38], [0.4, 1.95, -1.25], 3.0, 4.1, { out: 1 }], ['a', [0, 0.95, 0.38], [-0.4, 1.95, 1.25], 3.0, 4.1, { out: 1 }]],
  },
  'WW>Z>mumu': {
    name: 'A Z boson to two muons', formula: 'W+ W- > Z > mu+ mu-',
    text: 'Two W bosons fuse into a Z boson, which decays to a muon and an antimuon. Those two cross the whole detector.',
    legs: [...beams('W'), ['Z', HUB, D, FUSED, 2.65], ...pair('mu-', 'mu+')],
  },
  'WW>H>ZZ>eemumu': {
    name: 'A Higgs boson to four leptons', formula: 'W+ W- > H > Z Z > e+ e- mu+ mu-',
    text: 'Two W bosons fuse into a Higgs boson. It decays to two Z bosons, one to an electron and a positron, the other to a muon and an antimuon.',
    legs: [...beams('W'), ['H', HUB, [0, 0.3, 0], FUSED, 2.45], ['Z', [0, 0.3, 0], [0.1, 0.86, -0.6], 2.45, 3.0], ['Z', [0, 0.3, 0], [-0.1, 0.86, 0.6], 2.45, 3.0],
      ...fork([0.1, 0.86, -0.6], 'e-', 'e+', 3.0, -1), ...fork([-0.1, 0.86, 0.6], 'mu-', 'mu+', 3.0, 1)],
  },
  'aa>qqg': {
    name: 'Three jets', formula: 'a a > q qbar g',
    text: 'Two photons make a quark and an antiquark. The quark then gives off a gluon, which becomes the third jet.',
    legs: [...beams('a', [F1, F2]), ['q', F2, F1, FUSED, FUSED + 0.35], ['q', F1, [0.17, 0.72, -0.76], FUSED + 0.1, 2.7, { quiet: 1 }], ['q', [0.17, 0.72, -0.76], [0.6, 1.75, -1.7], 2.7, 3.7, { out: 1 }],
      ['g', [0.17, 0.72, -0.76], [-0.1, 1.95, -0.1], 2.7, 3.8, { out: 1 }], ['qbar', F2, [-0.45, 1.8, 1.25], FUSED + 0.1, 3.5, { out: 1 }]],
  },
  'aa>WW>munuqq': {
    name: 'Two W bosons', formula: "a a > W+ W- > q qbar' mu- nubar",
    text: 'Two photons make a pair of W bosons. One decays to a muon and an antineutrino, which nothing in the detector sees. The other makes two jets.',
    legs: [...beams('a'), ['W-', HUB, H1, FUSED, 2.8], ['W+', HUB, H2, FUSED, 2.8], ...fork(H1, 'mu-', 'nubar', 2.8, -1), ...fork(H2, 'q', 'qbar', 2.8, 1)],
  },
  'aa>ee': {
    name: 'An electron and a positron', formula: 'a a > e+ e-',
    text: 'Each muon gives off a photon. The photons exchange an electron, and an electron and a positron fly out.',
    legs: [...beams('a', [F1, F2]), ...swap('e-', 'e-', 'e+')],
  },
  'WW>bb': {
    name: 'Two b quarks', formula: 'W+ W- > b bbar',
    text: 'Two W bosons meet by exchanging a top quark, the heaviest particle known. A b quark and its antiquark fly out with 400 GeV each.',
    legs: [...beams('W', [F1, F2]), ...swap('t', 'b', 'bbar')],
  },
  'aa>pipi': {
    name: 'A soft collision', formula: 'a a > pi+ pi-',
    text: 'Two photons of low energy make a few pions. This happens far more often than anything else here. Pions are not fundamental: each is a quark and an antiquark.',
    legs: [...beams('a'), ['pi+', HUB, [0.35, 1.35, -0.95], FUSED, 3.5, { ball: 1 }], ['pi-', HUB, [-0.35, 1.35, 0.95], FUSED, 3.5, { ball: 1 }]],
  },
  // Those below come in a physics run (run.js).
  'WW>Z>qq': {
    name: 'A Z boson to two jets', formula: 'W+ W- > Z > q qbar',
    text: 'Two W bosons fuse into a Z boson. It decays to a quark and an antiquark, as seven in ten of them do. Each becomes a jet.',
    legs: [...beams('W'), ['Z', HUB, D, FUSED, 2.65], ...pair('q', 'qbar')],
  },
  'WW>H>bb': {
    name: 'A Higgs boson to two b quarks', formula: 'W+ W- > H > b bbar',
    text: 'Two W bosons fuse into a Higgs boson. It decays to a b quark and its antiquark, the most common way for it to go.',
    legs: [...beams('W'), ['H', HUB, D, FUSED, 2.65], ...pair('b', 'bbar')],
  },
  'mumu>mumu': {
    name: 'Two muons scatter', formula: 'mu+ mu- > mu+ mu-',
    text: 'The muon and the antimuon exchange a photon and bounce off each other. Each still has all of its 5 TeV, so its track hardly bends.',
    legs: [['mu-', [0, -0.15, -2.9], M1, 0, FUSED, { in: 1 }], ['mu+', [0, -0.75, 2.9], M2, 0, FUSED, { in: 1 }], ['a', M1, M2, FUSED, FUSED + 0.3],
      ['mu-', M1, [0.5, 1.75, 1.7], FUSED + 0.1, 3.5, { out: 1 }], ['mu+', M2, [-0.5, -1.6, -1.7], FUSED + 0.1, 3.5, { out: 1 }]],
  },
  'WW>WW>munuqq': {
    name: 'Two W bosons', formula: "W+ W- > W+ W- > q qbar' mu- nubar",
    text: 'Two W bosons scatter off each other. One decays to a muon and an antineutrino, which nothing in the detector sees. The other makes two jets.',
    legs: [...beams('W'), ['W-', HUB, H1, FUSED, 2.8], ['W+', HUB, H2, FUSED, 2.8], ...fork(H1, 'mu-', 'nubar', 2.8, -1), ...fork(H2, 'q', 'qbar', 2.8, 1)],
  },
  'WW>WWZ': {
    name: 'Two W bosons and a Z boson', formula: 'W+ W- > W+ W- Z',
    text: 'Two W bosons scatter and leave a Z boson behind as well. One W decays to a muon and an antineutrino, the other W and the Z to two jets each.',
    legs: [...beams('W'), ['W-', HUB, H1, FUSED, 2.8], ['W+', HUB, H2, FUSED, 2.8], ['Z', HUB, [0, 0.98, 0], FUSED, 2.9], ...fork(H1, 'mu-', 'nubar', 2.8, -1), ...fork(H2, 'q', 'qbar', 2.8, 1),
      ['q', [0, 0.98, 0], [0.75, 2.2, -0.3], 2.9, 4, { out: 1 }], ['qbar', [0, 0.98, 0], [-0.75, 2.2, 0.3], 2.9, 4, { out: 1 }]],
  },
  'WW>tt': {
    name: 'A top quark and its antiquark', formula: 'W+ W- > t tbar > b W+ bbar W-',
    text: 'Two W bosons exchange a b quark and make a pair of top quarks. A top quark lives too short a time to form a jet. It decays to a b quark and a W boson.',
    legs: [...beams('W', [F1, F2]), ['b', F1, F2, FUSED, FUSED + 0.35], ['tbar', F1, T1, FUSED + 0.1, 2.9], ['t', F2, T2, FUSED + 0.1, 2.9],
      ['bbar', T1, [0.6, 1.75, -1.75], 2.9, 4, { out: 1 }], ['W-', T1, [-0.4, 1.95, -0.75], 2.9, 4, { out: 1 }], ['b', T2, [-0.6, 1.75, 1.75], 2.9, 4, { out: 1 }], ['W+', T2, [0.4, 1.95, 0.75], 2.9, 4, { out: 1 }]],
  },
  'mumu>wino': {
    name: 'A hypothetical wino-like WIMP', formula: 'mu+ mu- > X+ X- > X0 pi+ X0 pi-',
    text: 'Nobody has seen a WIMP. If dark matter is one like the wino, it weighs about 2.8 TeV and has a charged partner that is barely heavier. The partner flies some 10 cm, through a few layers of silicon, and becomes the WIMP. Its track disappears.',
    legs: partners,
  },
  'mumu>higgsino': {
    name: 'A hypothetical higgsino-like WIMP', formula: 'mu+ mu- > X+ X- > X0 pi+ X0 pi-',
    text: 'If dark matter is a WIMP like the higgsino instead, it weighs about 1.1 TeV. Its charged partner flies some 3 cm, as far as the innermost layer of silicon, and becomes the WIMP. What is left to see is a short track and a soft pion.',
    legs: partners,
  },
  // For a file that does not say.
  '': {
    name: 'Two muons meet', formula: 'mu+ mu- > Z > f fbar',
    text: 'The file does not say what happened. This is the simplest thing that can: the muon and the antimuon turn into a Z boson or a photon, and that into a new pair.',
    legs: [['mu-', [0, -0.8, -2.9], HUB, 0, FUSED, { in: 1 }], ['mu+', [0, -0.8, 2.9], HUB, 0, FUSED, { in: 1 }], ['Z', HUB, D, FUSED, 2.65], ...pair('f', 'fbar')],
  },
};
const LOOP = 10.5; // s, from one time to the next
const FADE = 0.8;
const MOST = 40;

/** A formula for the page, from the names in PARTICLES. The browser itself sets it
 *  (MathML), in the font STIX Two Math. */
export function formula(text) {
  return math(text.split(' ').map((w) => {
    if (w === '>') return '<mo>→</mo>';
    const [s, sign, bar] = NAMES[w] ?? PARTICLES[w.replace("'", '')];
    const symbol = `<mi>${s}</mi>`;
    const letter = bar ? `<mover accent="true">${symbol.replace('<mi>', '<mi class="under">')}<mo stretchy="false">${bar === 2 ? '˜' : '¯'}</mo></mover>` : symbol;
    if (w.endsWith("'")) return `${letter}<mo lspace="0" rspace="0">′</mo>`; // its sign is raised already
    // The W leans into its sign.
    return sign ? `<msup>${letter}<mrow>${s === 'W' ? '<mspace width="0.12em"></mspace>' : ''}<mo>${sign}</mo></mrow></msup>` : letter;
  }).join(''));
}
const math = (inner) => `<math display="inline">${inner}</math>`;

/** The same on a canvas, in the ink that is set: returns its width. */
export function drawFormula(c, text, x, y, size) {
  const from = x;
  const letters = `400 ${size}px 'STIX Two Math', serif`;
  for (const w of text.split(' ')) {
    c.font = letters;
    if (w === '>') { x += size * 0.3; c.fillText('→', x, y); x += c.measureText('→').width + size * 0.3; continue; }
    const [s, sign, bar] = NAMES[w] ?? PARTICLES[w.replace("'", '')];
    c.fillText(slanted(s), x, y);
    const wide = c.measureText(slanted(s)).width;
    if (bar === 2) c.fillText('˜', x + wide * 0.62 - c.measureText('˜').width / 2, y - size * 0.2);
    else if (bar) c.fillRect(x + wide * 0.2, y - size * (/[bdfhkl]/.test(s) ? 0.82 : s === 't' ? 0.74 : 0.60), wide * 0.8, size * 0.05);
    x += wide;
    const above = w.endsWith("'") ? '′' : sign;
    if (above) {
      c.font = `400 ${size * 0.68}px 'STIX Two Math', serif`;
      c.fillText(above, x + size * 0.04, y - size * 0.34);
      x += c.measureText(above).width + size * 0.04;
    }
    x += size * 0.16;
  }
  return x - from;
}

/** The slanted letters of mathematics, which have places of their own in the font. */
const slanted = (c) => ({ μ: '𝜇', ν: '𝜈', γ: '𝛾', π: '𝜋', χ: '𝜒' })[c] ?? String.fromCodePoint(c.codePointAt(0) + (c < 'a' ? 0x1d434 - 65 : 0x1d44e - 97));

const time = { uT: { value: 0 }, uWave: { value: 0 }, uFade: { value: 1 }, uDeep: { value: 5 }, uBold: { value: 1 } }; // uDeep: where the fog begins, m

/** What is behind it all: light through fog, and shapes far too close to be sharp. */
const VOID = /* glsl */ `
vec3 emptiness(vec3 d) {
  vec3 c = mix(vec3(0.0085, 0.0085, 0.0105), vec3(0.019, 0.0165, 0.0155), smoothstep(-0.7, 0.8, d.y));
  vec3 p = d + 0.10 * sin(d.yzx * 2.3 + vec3(0.0, 1.7, 3.1) + uWave * vec3(0.05, 0.037, 0.043));
  // A horizon that is not there, and the colours of the detector left behind.
  c += vec3(0.034, 0.027, 0.021) * exp(-26.0 * (p.y + 0.10) * (p.y + 0.10));
  c += vec3(0.100, 0.066, 0.039) * exp(-5.0 * dot(p - vec3(-0.72, 0.42, -0.55), p - vec3(-0.72, 0.42, -0.55)));
  c += vec3(0.030, 0.048, 0.080) * exp(-3.4 * dot(p - vec3(-0.62, -0.25, 0.74), p - vec3(-0.62, -0.25, 0.74)));
  c += vec3(0.050, 0.040, 0.034) * exp(-3.5 * dot(p - vec3(0.80, 0.30, 0.52), p - vec3(0.80, 0.30, 0.52)));
  return c;
}`;

const DOME = () => new ShaderMaterial({
  uniforms: { ...light, ...time },
  side: BackSide,
  depthWrite: false,
  vertexShader: `
varying vec3 vD;
void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position, 1.0); gl_Position.z = gl_Position.w * 0.99999; }`,
  fragmentShader: `
${LIGHT}
uniform float uWave;
varying vec3 vD;
${VOID}
void main() {
  vec3 d = normalize(vD);
  vec3 c = emptiness(d);
  // Points of light, far out of focus.
  float turn = uWave * 0.012;
  vec3 q = vec3(cos(turn) * d.x - sin(turn) * d.z, d.y, sin(turn) * d.x + cos(turn) * d.z);
  for (int i = 0; i < 22; i++) {
    float k = float(i);
    float y = 1.0 - (k + 0.5) / 11.0;
    float a = k * 2.39996 + 0.6 * sin(k * 5.1);
    vec3 at = vec3(sqrt(1.0 - y * y) * cos(a), y * 0.72 + 0.06 * sin(uWave * 0.11 + k), sqrt(1.0 - y * y) * sin(a));
    float size = 0.07 + 0.11 * fract(k * 0.618);
    float r = length(q - at) / size;
    c += mix(vec3(0.062, 0.039, 0.022), vec3(0.018, 0.029, 0.048), step(0.55, fract(k * 0.381))) * (1.0 - smoothstep(0.80, 1.05, r)) * (0.6 + 0.4 * r * r) * (0.5 + 0.5 * sin(uWave * 0.17 + k * 1.9));
  }
  gl_FragColor = vec4(expose(c), 1.0);
  gl_FragColor.rgb += grain();
}`,
});

/** The way of one leg. aKind: 0 straight, 1 wave, 2 coil, 3 dashes, 4 only a point. */
const PATH = /* glsl */ `
attribute vec3 aFrom, aTo, aTint;
attribute vec4 aLook; // kind, direction of the arrow, radius, radius of what moves along it
attribute vec4 aTime; // from, to, comes from afar, goes far away
uniform float uT, uWave, uFade, uBold;
varying vec3 vN, vP, vTint;
varying float vGlow;
float far; vec3 dir, e1, e2;
void begin() {
  vec3 d = aTo - aFrom;
  far = max(length(d), 1e-4);
  dir = aLook.x > 3.5 ? vec3(0.0, 1.0, 0.0) : d / far;
  e1 = normalize(cross(dir, vec3(1.0, 0.07, 0.15)));
  e2 = cross(e1, dir);
}
vec3 way(float s) {
  vec3 p = aFrom + dir * s;
  float room = smoothstep(0.0, 0.16, s) * smoothstep(0.0, 0.16, far - s);
  if (aLook.x > 0.5 && aLook.x < 1.5) p += e1 * (aLook.z > 0.0145 ? 0.050 * sin(s * 34.0 - uWave * 5.0) : 0.062 * sin(s * 23.0 - uWave * 5.0)) * room;
  else if (aLook.x > 1.5 && aLook.x < 2.5) { float a = s * 44.0 - uWave * 2.5; p += (e1 * sin(a) + e2 * cos(a)) * 0.062 * room; }
  return p;
}
float front() { return aTime.y > aTime.x ? clamp((uT - aTime.x) / (aTime.y - aTime.x), 0.0, 1.0) : step(aTime.x, uT); }
`;

const PAINT = /* glsl */ `
${LIGHT}
uniform float uT, uWave, uFade, uDeep;
varying vec3 vN, vP, vTint;
varying float vGlow;
${VOID}
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vP);
  float nv = max(dot(n, v), 0.0);
  vec3 f = vTint + (1.0 - vTint) * pow(1.0 - nv, 5.0);
  vec3 c = f * studio(reflect(-v, n), 0.28, 1.0) * 0.8;
  c += vTint * (KEY_C * max(dot(n, uKey), 0.0) * 0.20 + (FILL_C * (0.6 + 0.4 * n.y) + SKY) * 0.40);
  c += vTint * vGlow;
  // The fog between.
  float z = length(cameraPosition - vP);
  c = mix(emptiness(-v), c, exp(-0.13 * max(z - uDeep, 0.0)) * uFade);
  gl_FragColor = vec4(expose(c), 1.0);
  gl_FragColor.rgb += grain();
}`;

const LINE = () => new ShaderMaterial({
  uniforms: { ...light, ...time },
  vertexShader: `
${PATH}
float thick(float s) {
  float r = aLook.z * uBold;
  if (aLook.x > 2.5) { // dashes with round ends
    float gap = 0.115, half_ = 0.030;
    float x = max(abs(fract(s / gap) - 0.5) * gap - (half_ - r * 0.5), 0.0) / r;
    r *= sqrt(max(1.0 - x * x, 0.0));
  }
  r *= mix(1.0, smoothstep(0.0, 0.55, s / far), aTime.z) * mix(1.0, smoothstep(1.0, 0.45, s / far), aTime.w);
  if (aLook.y != 0.0) { // which way the particle's number flows
    float x = (s - far * mix(mix(0.52, 0.72, aTime.z), 0.36, aTime.w)) * aLook.y / 0.15 + 0.5;
    if (x > 0.0 && x < 1.0) r = max(r, 0.052 * uBold * (1.0 - x));
  }
  float tip = front() * far;
  return r * smoothstep(tip, tip - 0.05, s) * step(0.001, front()) * uFade;
}
void main() {
  begin();
  if (aLook.x > 3.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float s = position.x * far;
  float h = 0.004;
  vec3 p = way(s);
  vec3 T = normalize(way(s + h) - way(s - h));
  vec3 n1 = normalize(cross(T, e2));
  vec3 n2 = cross(n1, T);
  vec3 n = n1 * position.y + n2 * position.z;
  float r = thick(s);
  float slope = clamp((thick(s + h) - thick(s - h)) / (2.0 * h), -1.5, 1.5);
  vec4 w = modelMatrix * vec4(p + n * r, 1.0);
  vP = w.xyz;
  vN = mat3(modelMatrix) * (n - T * slope);
  vTint = aTint;
  float tip = front() * far;
  float run = front() < 1.0 ? 1.6 * exp(-7.0 * (tip - s)) : 1.6 * exp(-7.0 * (uT - aTime.y) - 7.0 * (far - s));
  // Afterwards a little light keeps going the same way.
  float beat = fract((uWave - 0.55 * (aTime.x + s / far * (aTime.y - aTime.x))) * 0.30);
  vGlow = run + 0.55 * exp(-60.0 * (beat - 0.5) * (beat - 0.5)) * step(1.0, front());
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
  fragmentShader: PAINT,
});

const BALL = () => new ShaderMaterial({
  uniforms: { ...light, ...time },
  vertexShader: `
${PATH}
void main() {
  begin();
  float f = front();
  float r = abs(aLook.w) * uBold * smoothstep(0.0, 0.06, f);
  if (aLook.x < 3.5 && aLook.w > 0.0) r *= smoothstep(1.0, mix(0.985, 0.6, aTime.w), f) * mix(1.0, smoothstep(0.0, 0.4, f), aTime.z);
  float age = uT - aTime.x;
  if (aLook.x > 3.5) r *= 1.0 + 1.1 * exp(-5.0 * max(age, 0.0));
  vec4 w = modelMatrix * vec4(way(f * far) * (aLook.x > 3.5 ? 0.0 : 1.0) + (aLook.x > 3.5 ? aFrom : vec3(0.0)) + position * r * uFade, 1.0);
  vP = w.xyz;
  vN = mat3(modelMatrix) * position;
  vTint = aTint;
  vGlow = aLook.x > 3.5 ? 5.0 * exp(-3.0 * max(age, 0.0)) : 0.5;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
  fragmentShader: PAINT,
});

/** Light at the points where something happens. */
const FLASH = () => new ShaderMaterial({
  uniforms: { ...light, ...time },
  transparent: true, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, depthWrite: false, depthTest: false,
  vertexShader: `
attribute vec3 aFrom; attribute vec4 aLook, aTime;
uniform float uT, uFade;
varying vec2 vQ; varying float vI;
void main() {
  float age = uT - aTime.x;
  vI = age < 0.0 || aLook.x < 3.5 ? 0.0 : (0.85 * exp(-2.6 * age) + 0.035) * uFade;
  vQ = position.xy;
  vec4 v = viewMatrix * modelMatrix * vec4(aFrom, 1.0);
  v.xy += position.xy * (0.55 + 0.35 * (1.0 - exp(-3.0 * max(age, 0.0)))) * length(modelMatrix[0].xyz);
  gl_Position = vI > 0.0 ? projectionMatrix * v : vec4(2.0, 2.0, 2.0, 1.0);
}`,
  fragmentShader: `
varying vec2 vQ; varying float vI;
void main() {
  float r = min(length(vQ), 1.0);
  float a = (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(vec3(1.0, 0.80, 0.56) * vI * (a * a * 1.6 + a * 0.22), 0.0); // it covers nothing of a real room
}`,
});

function instanced(g) {
  const i = new InstancedBufferGeometry();
  i.index = g.index;
  i.setAttribute('position', g.attributes.position);
  return i;
}
function tube(along = 220, around = 10) {
  const p = [];
  const at = [];
  for (let i = 0; i <= along; i++) for (let k = 0; k < around; k++) { const a = (k / around) * 2 * Math.PI; p.push(i / along, Math.cos(a), Math.sin(a)); }
  for (let i = 0; i < along; i++) for (let k = 0; k < around; k++) { const [a, b] = [i * around + k, i * around + ((k + 1) % around)]; at.push(a, a + around, b, b, a + around, b + around); }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex(at);
  return g;
}
const square = () => { const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]); return g; };

// ── names ──────────────────────────────────────────────────────────────────

const EM = 56; // px of the symbol in the texture
const ROW = 92;

function atlas() {
  const c = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 });
  const g = c.getContext('2d');
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#f7f0e7';
  const at = {};
  let [x, y] = [0, 0];
  for (const [id, [symbol, sign, bar]] of Object.entries(PARTICLES)) {
    const big = `400 ${EM * 1.14}px 'STIX Two Math', serif`;
    const raised = `400 ${EM * 0.76}px 'STIX Two Math', serif`;
    g.font = big;
    const w = g.measureText(slanted(symbol)).width;
    g.font = raised;
    const s = sign ? g.measureText(sign).width + 2 : 0;
    const width = Math.ceil(w + s) + 14;
    if (x + width > c.width) { x = 0; y += ROW; }
    const [left, base] = [x + 6, y + 66];
    g.font = big;
    g.fillText(slanted(symbol), left, base);
    if (bar) g.fillRect(left + w * 0.2, base - EM * (/[bdfhkl]/.test(symbol) ? 0.92 : symbol === 't' ? 0.84 : 0.70), w * 0.8, 3.5);
    g.font = raised;
    if (sign) g.fillText(sign, left + w + 3, base - EM * 0.36);
    at[id] = [x, y, width];
    x += width;
  }
  const map = new CanvasTexture(c);
  map.generateMipmaps = true;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  return { map, at, size: c.width };
}

/** Names beside the lines, always level and of one size. They are laid out on the screen. */
class Names extends Mesh {
  constructor() {
    const sheet = atlas();
    const g = new BufferGeometry();
    const n = 20;
    g.setAttribute('position', new BufferAttribute(new Float32Array(n * 12), 3)); // on the screen, or for a headset in the world
    g.setAttribute('uv', new BufferAttribute(new Float32Array(n * 8), 2));
    g.setAttribute('aShow', new BufferAttribute(new Float32Array(n * 4), 1));
    g.setIndex(Array.from({ length: n }, (_, i) => [0, 1, 2, 2, 1, 3].map((k) => i * 4 + k)).flat());
    super(g, new ShaderMaterial({
      uniforms: { map: { value: sheet.map }, uFlat: { value: 1 } }, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: 'uniform float uFlat; attribute float aShow; varying vec2 vUv; varying float vA; void main() { vUv = uv; vA = aShow; gl_Position = uFlat > 0.5 ? vec4(position.xy, 0.0, 1.0) : projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D map; varying vec2 vUv; varying float vA;
void main() {
  vec4 t = texture2D(map, vUv, -0.6);
  // A soft dark edge, for where a line runs behind.
  gl_FragColor = vec4(t.rgb / max(t.a, 0.01), t.a * vA);
}`,
    }));
    Object.assign(this, { sheet, frustumCulled: false, renderOrder: 1, n, list: [] });
  }

  set(legs) {
    // Name every particle, but not the same one twice where it is plain.
    this.list = legs.filter((l) => !l.quiet).slice(0, this.n).map((leg) => ({ leg, at: this.sheet.at[leg.id], x: NaN, y: 0, a: 0 }));
  }

  setFlat(on) {
    this.material.uniforms.uFlat.value = on ? 1 : 0;
    for (const l of this.list) l.x = NaN;
  }

  /** `free`: left, top, right and bottom of the part of the page without words, px.
   *  Without it this is for a headset: they are laid out as `camera` would see them, on
   *  a page of its own, and then put into the room at the distance of their lines. */
  layout(matrix, camera, t, fade, dt, free) {
    const room = !free;
    const [w, h] = room ? [900, 900] : [innerWidth, innerHeight];
    free ??= [-1e4, -1e4, 1e4, 1e4];
    const scale = (room ? 0.48 : Math.min(w, h) < 500 ? 0.34 : 0.38);
    const put = (p) => { _a.copy(p).applyMatrix4(matrix).project(camera); return [((_a.x + 1) / 2) * w, ((1 - _a.y) / 2) * h, _a.z < 1]; };
    const [cx, cy] = put(_b.set(0, 0.1, 0));
    const tall = 88 * scale;
    for (const l of this.list) {
      const { leg } = l;
      l.w = l.at[2] * scale;
      l.h = tall;
      const from = put(leg.from);
      const to = put(leg.to);
      // Where along it there is room. What comes in or goes out is named near its end.
      const tries = leg.in ? [0.5, 0.6, 0.7, 0.8, 0.9] : leg.out ? [0.72, 0.62, 0.52, 0.42, 0.32] : [0.5];
      let spot;
      for (const u of tries) {
        spot = put(_b.lerpVectors(leg.from, leg.to, u));
        if (spot[2] && spot[0] > free[0] + l.w * 0.6 && spot[0] < free[2] - l.w * 0.6 && spot[1] > free[1] + 20 && spot[1] < free[3] - 20) break;
      }
      let [nx, ny] = [to[1] - from[1], from[0] - to[0]];
      const len = Math.hypot(nx, ny) || 1;
      nx /= len; ny /= len;
      // On the side away from what starts at the same point, or else from the middle.
      let side = 0;
      for (const o of leg.others) { const m = put(_b.lerpVectors(o.from, o.to, 0.6)); side -= (m[0] - from[0]) * nx + (m[1] - from[1]) * ny; }
      if (!leg.others.length) side = (spot[0] - cx) * nx + (spot[1] - cy) * ny;
      if (side < 0 || (!leg.others.length && side < 4 && nx < 0)) { nx = -nx; ny = -ny; }
      const off = 11 + Math.abs(nx) * l.w * 0.5 + Math.abs(ny) * l.h * 0.5 + (leg.kind ? 7 * h / 900 : 0);
      l.gx = spot[0] + nx * off;
      l.gy = spot[1] + ny * off;
      l.far = room ? -_b.applyMatrix4(matrix).applyMatrix4(camera.matrixWorldInverse).z : 1;
      l.show = spot[2] ? Math.min(1, Math.max(0, (t - leg.t0 - (leg.t1 - leg.t0) * 0.45) / 0.35)) * fade : 0;
    }
    for (let k = 0; k < 6; k++) {
      for (const [i, a] of this.list.entries()) for (const b of this.list.slice(i + 1)) {
        const dx = (a.w + b.w) / 2 + 6 - Math.abs(a.gx - b.gx);
        const dy = (a.h + b.h) / 2 - 4 - Math.abs(a.gy - b.gy);
        if (dx <= 0 || dy <= 0) continue;
        const s = (a.gy <= b.gy ? -dy : dy) / 2;
        a.gy += s; b.gy -= s;
      }
      for (const l of this.list) {
        l.gx = Math.min(free[2] - l.w / 2, Math.max(free[0] + l.w / 2, l.gx));
        l.gy = Math.min(free[3] - l.h / 2, Math.max(free[1] + l.h / 2, l.gy));
      }
    }
    const { position, uv, aShow } = this.geometry.attributes;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const k = dt ? 1 - Math.exp(-dt * 9) : 1;
    const S = this.sheet.size;
    for (let i = 0; i < this.n; i++) {
      const l = this.list[i];
      if (!l) { for (let c = 0; c < 4; c++) { position.setXYZ(i * 4 + c, 2, 2, 0); aShow.setX(i * 4 + c, 0); } continue; }
      if (Number.isNaN(l.x) || l.show === 0) { l.x = l.gx; l.y = l.gy; } else { l.x += (l.gx - l.x) * k; l.y += (l.gy - l.y) * k; }
      for (let c = 0; c < 4; c++) {
        const [u, v] = [c & 1, c >> 1];
        _a.set(((l.x + (u - 0.5) * l.w) / w) * 2 - 1, 1 - ((l.y + (0.5 - v) * ROW * scale) / h) * 2, 0);
        if (room) _a.set(_a.x * tan * l.far, _a.y * tan * l.far, -l.far).applyMatrix4(camera.matrixWorld);
        position.setXYZ(i * 4 + c, _a.x, _a.y, _a.z);
        aShow.setX(i * 4 + c, room ? l.show * Math.min(1, Math.max(0, l.far * 5 - 0.8)) : l.show); // not in one's face
        uv.setXY(i * 4 + c, (l.at[0] + u * l.at[2]) / S, 1 - (l.at[1] + (1 - v) * ROW) / S);
      }
    }
    position.needsUpdate = uv.needsUpdate = aShow.needsUpdate = true;
  }
}
const _a = new Vector3();
const _b = new Vector3();

// ── the whole ──────────────────────────────────────────────────────────────

export class Quanta extends Group {
  constructor(overlay) {
    super();
    this.dome = new Mesh(new SphereGeometry(50, 48, 32), DOME());
    this.names = new Names();
    this.names.layers.set(overlay);
    this.spread = new Group();
    this.buffers = Object.fromEntries([['aFrom', 3], ['aTo', 3], ['aTint', 3], ['aLook', 4], ['aTime', 4]].map(([k, n]) => [k, new InstancedBufferAttribute(new Float32Array(MOST * n), n)]));
    this.parts = [[tube(), LINE()], [new IcosahedronGeometry(1, 3), BALL()], [square(), FLASH()]].map(([g, m]) => {
      const i = instanced(g);
      for (const [k, b] of Object.entries(this.buffers)) i.setAttribute(k, b);
      const mesh = new Mesh(i, m);
      mesh.frustumCulled = false;
      return mesh;
    });
    this.spread.add(...this.parts);
    this.add(this.dome, this.spread, this.names);
    for (const m of [this.dome, this.names]) m.frustumCulled = false;
    this.t = 0;
  }

  /** Draw another process, from its beginning. */
  set(process) {
    this.process = PROCESSES[process] ?? PROCESSES[''];
    this.t = 0;
    const legs = this.process.legs.map(([id, from, to, t0, t1, o = {}]) => ({ id, from: new Vector3(...from), to: new Vector3(...to), t0, t1, kind: KIND[id] ?? 0, ...o }));
    for (const l of legs) l.others = legs.filter((o) => o !== l && o.from.equals(l.from));
    const points = new Map(); // where legs meet
    for (const l of legs) for (const [p, t, open] of [[l.from, l.t0, l.in], [l.to, l.t1, l.out || l.ball]]) {
      if (open) continue;
      const key = p.toArray().join();
      points.set(key, { p, t: Math.max(l.from === p ? 0 : t, points.get(key)?.t ?? 0) });
    }
    const { aFrom, aTo, aTint, aLook, aTime } = this.buffers;
    let i = 0;
    for (const l of legs) {
      const heavy = l.kind === 1 && l.id !== 'a';
      const flow = l.kind || l.ball ? 0 : ANTI.has(l.id) ? -1 : 1;
      aFrom.setXYZ(i, ...l.from); aTo.setXYZ(i, ...l.to);
      aTint.setXYZ(i, ...TINT[PARTICLES[l.id][3]]);
      aLook.setXYZW(i, l.kind, flow, [0.0165, heavy ? 0.017 : 0.013, 0.012, 0.024][l.kind], l.ball ? -0.105 : [0.046, 0.030, 0.030, 0.062][l.kind]);
      aTime.setXYZW(i++, l.t0, l.t1, l.in ? 1 : 0, l.out ? 1 : 0);
    }
    for (const { p, t } of points.values()) {
      aFrom.setXYZ(i, ...p); aTo.setXYZ(i, ...p);
      aTint.setXYZ(i, ...TINT.pearl);
      aLook.setXYZW(i, 4, 0, 0, 0.032);
      aTime.setXYZW(i++, t, t, 0, 0);
    }
    for (const b of Object.values(this.buffers)) b.needsUpdate = true;
    for (const m of this.parts) m.geometry.instanceCount = i;
    this.legs = legs;
    this.names.set(legs);
  }

  /** Returns true at the moment the two halves meet. `still`: all of it, without moving. */
  update(dt, still, camera, free) {
    const before = this.t;
    if (still) this.t = 6;
    else {
      this.t += dt;
      time.uWave.value += dt;
      if (this.t > LOOP) this.t = 0;
    }
    time.uT.value = this.t;
    const fade = still ? 1 : Math.min(1, Math.max(0, (LOOP - 0.15 - this.t) / FADE));
    time.uFade.value = fade * fade * (3 - 2 * fade);
    time.uBold.value = free && innerWidth < innerHeight ? 1.5 : 1; // small on a phone
    this.updateMatrixWorld(true);
    // Over a real room there is no fog.
    time.uDeep.value = this.dome.visible ? camera.position.distanceTo(_a.setFromMatrixPosition(this.spread.matrixWorld)) : 1e3;
    this.names.layout(this.spread.matrixWorld, camera, this.t, fade * Math.min(1, (this.spread.scale.x - 0.55) / 0.4), dt, free);
    return before < FUSED && this.t >= FUSED;
  }
}
