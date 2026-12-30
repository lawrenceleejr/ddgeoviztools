// Beam-induced background. Muons in the beams decay on their way in; what comes of
// that showers in the nozzles, which take nearly all of it, and what leaks out sprays the detector with
// soft hits: most in the electromagnetic calorimeter, fewer the further out. They
// come with the beams, a little before the products of the collision, and fizzle out
// over the next seconds, as reconstruction leaves the background behind. What stays
// is the physics.
//
// During a physics run (run.js) there is no end to it: each hit comes and goes again and
// again, somewhere else around the beam each time, until the run is paused. Hits that come back
// sooner are as many to the eye, so it takes fewer of them.
//
// One pool of hits, made once. Each collision turns it, mirrors it and leaves a
// third of it out, so that no two look the same and nothing is uploaded.
import {
  AddEquation, AlwaysDepth, BufferAttribute, CustomBlending, GreaterDepth, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  LessEqualDepth, Mesh, OneFactor, ShaderMaterial, ZeroFactor,
} from 'three';
import { light, LIGHT, CAMERA_LOCAL } from './light.js';

const N = { nozzle: 20000, barrel: 7600, endcap: 3600, tracker: 1300, hcal: 260 };
const RUN = 0.6; // the share of the hits that a run needs
export const LASTS = 4.2; // s after the collision, when the last one is gone

// Where the silicon is, m: [radius, half length] and [z, inner radius, outer radius].
const LAYERS = [[0.031, 0.07], [0.052, 0.07], [0.075, 0.07], [0.102, 0.07], [0.127, 0.48], [0.345, 0.48], [0.556, 0.69], [0.822, 1.26], [1.152, 1.26], [1.485, 1.26]];
const DISKS = [[0.08, 0.03, 0.11], [0.12, 0.03, 0.11], [0.2, 0.04, 0.11], [0.28, 0.05, 0.11], [0.52, 0.1, 0.43], [0.81, 0.17, 0.55], [1.08, 0.2, 0.55], [1.38, 0.25, 0.55], [1.66, 0.28, 0.55], [1.95, 0.31, 0.55], [2.18, 0.33, 0.55], [1.31, 0.6, 1.48], [1.61, 0.6, 1.48], [1.88, 0.6, 1.48], [2.19, 0.6, 1.48]];
/** The outside of a nozzle at a distance along the beam, m. */
export const nozzle = (z) => (z < 1 ? 0.01 + ((z - 0.06) / 0.94) * 0.166 : 0.176 + ((z - 1) / 4.95) * 0.374);

/** Where each hit is, when it comes (as the distance that the event's front has gone;
 *  negative before the collision), its size, and whether it is inside a nozzle. */
export function shower(random = Math.random) {
  const all = [];
  const pick = (a) => a[Math.floor(random() * a.length)];
  const fall = (length, most) => { let x; do x = -Math.log(1 - random()) * length; while (x > most); return x; };
  const side = () => (random() < 0.5 ? -1 : 1);
  const add = (x, y, z, inside = 0) => {
    // It left the beam somewhere along the nozzle on its side and flew here in a straight
    // line, which is a shorter way than by the collision point.
    const from = Math.sign(z) * (Math.max(1.2, Math.abs(z)) + random() * 3.5);
    const at = inside ? -Math.abs(z) + fall(0.15, 1) : Math.hypot(x, y, z - from) - Math.abs(from) + fall(0.25, 2);
    all.push([x, y, z, 0.004 + 0.008 * random() ** 3, at, inside]);
  };
  const around = (r, z, inside) => { const a = 2 * Math.PI * random(); add(r * Math.cos(a), r * Math.sin(a), z, inside); };
  for (let i = 0; i < N.nozzle; i++) {
    // Densest around the bore and towards the tip, where the walls are thin.
    const z = 0.08 + 5.8 * random() ** 1.5;
    around(Math.min(0.97 * nozzle(z), 0.004 + fall(0.5 * nozzle(z), 0.95 * nozzle(z))), side() * z, 1);
  }
  for (let i = 0; i < N.barrel; i++) {
    // Twelve flat staves, most of it in their first layers.
    const a = (Math.floor(random() * 12) + 0.5) * (Math.PI / 6);
    const r = 1.865 + fall(0.04, 0.185);
    const t = (2 * random() - 1) * r * Math.tan(Math.PI / 12);
    add(r * Math.cos(a) - t * Math.sin(a), r * Math.sin(a) + t * Math.cos(a), (2 * random() - 1) * 2.3);
  }
  for (let i = 0; i < N.endcap; i++) around(0.32 + fall(0.42, 1.7), side() * (2.315 + fall(0.05, 0.25)));
  for (let i = 0; i < N.tracker; i++) {
    if (random() < 0.55) { const [r, l] = LAYERS[Math.min(LAYERS.length - 1, Math.floor(fall(3, 10)))]; around(r, (2 * random() - 1) * l); } else {
      const [z, r0, r1] = pick(DISKS);
      around(r0 + fall((r1 - r0) * 0.35, r1 - r0), side() * z);
    }
  }
  for (let i = 0; i < N.hcal; i++) {
    if (random() < 0.5) around(2.16 + fall(0.25, 1.8), (2 * random() - 1) * 2.4); else around(0.45 + fall(0.5, 3), side() * (2.62 + fall(0.25, 1.5)));
  }
  return all;
}

export class Bib extends Group {
  constructor() {
    super();
    const specks = (hits) => {
      const g = new InstancedBufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array([-1.7321, -1, 0, 1.7321, -1, 0, 0, 2, 0]), 3)); // around a disc
      g.setIndex([0, 1, 2]);
      const where = new Float32Array(hits.length * 4);
      const when = new Float32Array(hits.length * 3);
      hits.forEach(([x, y, z, size, at, inside], i) => { where.set([x, y, z, size], i * 4); when.set([at, inside, Math.random()], i * 3); });
      g.setAttribute('aHit', new InstancedBufferAttribute(where, 4));
      g.setAttribute('aWhen', new InstancedBufferAttribute(when, 3));
      g.instanceCount = hits.length;
      return g;
    };
    const hits = shower();
    // In any order, so that the first ones are a fair sample.
    for (let i = hits.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [hits[i], hits[j]] = [hits[j], hits[i]]; }
    const inside = specks(hits.filter((h) => h[5]));
    const outside = specks(hits.filter((h) => !h[5]));
    this.uniforms = { ...light, uAge: { value: 0 }, uTurn: { value: 0 }, uFlip: { value: 1 }, uSeed: { value: 0 }, uRun: { value: 0 }, uFrom: { value: 0 }, uStop: { value: 1e9 } };
    const material = (depthFunc, share) => new ShaderMaterial({
      uniforms: { ...this.uniforms, uShare: { value: share } },
      depthFunc,
      vertexShader: /* glsl */ `
attribute vec4 aHit;  // where, m; half its size
attribute vec3 aWhen; // when it comes, 1 inside a nozzle, a random number
uniform highp float uAge, uFrom, uStop;
uniform float uFront, uTurn, uFlip, uSeed, uKick, uEnds, uRun;
uniform float uShare;
varying vec2 vQ;
varying vec3 vC;
${CAMERA_LOCAL}
void main() {
  float chance = fract(aWhen.z * 91.7 + uSeed);
  float since = uFront - aWhen.x; // m of flight since it came
  // Each goes out in its own time, the last ones together with none left behind.
  float end = 1.1 + 2.9 * fract(aWhen.z * 37.3 + uSeed * 1.7);
  float left = 1.0 - smoothstep(end - 0.7, end, uAge);
  float turn = uTurn;
  if (uRun > 0.5) {
    float period = 1.22 + 0.28 * fract(aWhen.z * 37.3); // hardly longer than one lasts
    float phase = fract(aWhen.z * 91.7 + uSeed) * period;
    float n = floor((min(uAge, uStop) + phase) / period);
    float born = n * period - phase;
    // After the last crossing time goes slower for them: what is lit gutters for seconds.
    float age = min(uAge, uStop) - born + max(uAge - uStop, 0.0) * (0.16 + 0.5 * fract(aWhen.z * 53.1));
    end = 0.45 + 0.75 * fract(aWhen.z * 17.9 + uSeed);
    left = 1.0 - smoothstep(end - 0.4, end, age);
    since = born < uFrom ? -1.0 : age * 6.0;
    chance = 0.0;
    turn += 0.5236 * floor(12.0 * fract(sin(n * 12.9 + aWhen.z * 78.2) * 437.5));
  }
  if (chance > 0.67 || since < 0.0 || left <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vQ = position.xy;
  float c = cos(turn), s = sin(turn);
  vec3 p = vec3(aHit.x * c - aHit.y * s, aHit.x * s + aHit.y * c, aHit.z * uFlip);
  // What is taken out of the way of a view along the beam takes its hits along.
  if (aWhen.y > 0.5 || abs(p.z) > 2.31) left *= 1.0 - uEnds;
  if (left <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float size = length(modelMatrix[0].xyz);
  vec4 at = modelViewMatrix * vec4(p, 1.0);
  // Between the least that a screen can show and a speck, however close one is.
  float hair = 0.0016 * length(cameraLocal() - p);
  float half_ = clamp(aHit.w * 1.6, hair, 2.6 * hair) * (0.6 + 0.4 * left);
  at.xy += position.xy * half_ * size;
  gl_Position = projectionMatrix * at;
  // Bright as it lands, then a dying ember that gutters.
  float hot = 1.0 + 2.5 * exp(-max(since, 0.0) * 1.6);
  float gutter = 1.0 - 0.6 * uKick * (1.0 - left) * step(0.5, fract(uAge * 7.0 + aWhen.z * 13.0));
  vec3 tint = mix(vec3(0.52, 0.76, 1.0), vec3(0.78, 0.86, 1.0), fract(aWhen.z * 7.7));
  // Seen along the beam they lie one behind the other.
  vC = tint * hot * left * gutter * uShare * (1.0 - 0.8 * uEnds);
  // Many in a small space: most are faint, a few are bright.
  if (aWhen.y > 0.5) vC *= 0.35 + 1.6 * pow(fract(aWhen.z * 53.9), 6.0);
}`,
      fragmentShader: /* glsl */ `
${LIGHT}
varying vec2 vQ;
varying vec3 vC;
void main() {
  float r2 = dot(vQ, vQ);
  if (r2 > 1.0) discard;
  vec3 c = vC * (1.0 - r2) * (1.0 - r2);
  gl_FragColor = vec4(uPost > 0.5 ? c : 0.8 * (1.0 - exp(-c)), 0.0);
}`,
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneFactor,
    });
    // In full where nothing is in front, and faintly through metal. Those in a nozzle are
    // always in metal, so they are drawn once, whatever is in front.
    for (const m of [new Mesh(outside, material(LessEqualDepth, 0.9)), new Mesh(outside, material(GreaterDepth, 0.11)), new Mesh(inside, material(AlwaysDepth, 0.55))]) {
      m.frustumCulled = false;
      m.renderOrder = 0.65;
      this.add(m);
    }
  }

  share = 1; // of the hits, on a machine that falls behind

  /** How many are drawn. */
  count(share) { for (const { geometry: g } of this.children) g.instanceCount = Math.round(g.attributes.aHit.count * share); }

  /** Another one of the many that there could have been. */
  shuffle() {
    const { uTurn, uFlip, uSeed } = this.uniforms;
    uTurn.value = Math.floor(Math.random() * 12) * (Math.PI / 6); // the calorimeter has twelve sides
    uFlip.value = Math.random() < 0.5 ? -1 : 1;
    uSeed.value = Math.random();
  }

  /** `t`: s since the beams met. */
  update(t, there) {
    this.visible = there && t < LASTS;
    this.uniforms.uAge.value = Math.max(0, t);
    this.uniforms.uRun.value = 0;
    if (this.visible) this.count(1);
  }

  /** All the time, as in a physics run. */
  sparkle({ clock, since, until }, there) {
    this.visible = there && clock < until + 7;
    const { uAge, uRun, uFrom, uStop } = this.uniforms;
    [uAge.value, uRun.value, uFrom.value, uStop.value] = [clock, 1, since, until];
    this.count(RUN * this.share);
  }
}
