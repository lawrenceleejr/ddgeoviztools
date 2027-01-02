// The machine that brings the beams in: the final-focus magnets on both sides,
// running off into the dark. Where they are, how long and which kind is from
// the 10 TeV interaction-region optics in MINT (see scripts/make-lattice.mjs);
// the cryostats' outsides are drawn, wider where the beam is wider.
import { BufferAttribute, BufferGeometry, Mesh, ShaderMaterial } from 'three';
import { light, LIGHT, CAMERA_LOCAL } from './light.js';
import { BACKDROP } from './studio.js';
import magnets from './lattice.json';

const SIDES = 22;
const PIPE = 0.07;
export const FLOOR = -5.98;
const STEEL = [0.17, 0.165, 0.16];
const PIER = [0.035, 0.034, 0.034];
// Close in tone, like the detector: cool, neutral, a little warm.
const SKIN = { focus: [0.085, 0.095, 0.115], defocus: [0.10, 0.10, 0.105], bend: [0.135, 0.10, 0.08] };

const there = { value: 1 };
export const radius = (beam) => 0.3 + 2.6 * beam;
const PIER_HALF = [0.16, 0.22];
/** What a magnet stands on: where along the beam, how high, and how wide and long by half. */
export function piers({ z: [from, to], beam }) {
  const [a, b] = [from + 0.06, to - 0.06];
  const n = Math.max(1, Math.round((b - a) / 5));
  return Array.from({ length: n }, (_, i) => ({ z: a + ((b - a) * (i + 0.5)) / n, top: -radius(beam) * 0.9, half: PIER_HALF }));
}

/** How far out the machine reaches at `z`: the wider of the magnets on both sides of
 *  a gap; 0 in the detector and past the last one. */
export function girth(z) {
  const at = Math.abs(z);
  if (at < magnets[0].z[0] || at > magnets.at(-1).z[1]) return 0;
  const next = magnets.findIndex((m) => at <= m.z[1]);
  return Math.max(...magnets.slice(at < magnets[next].z[0] ? next - 1 : next, next + 1).map((m) => radius(m.beam)));
}

export class Lattice extends Mesh {
  constructor() {
    const pos = [];
    const nor = [];
    const col = [];
    const tri = (a, b, c, n, color) => {
      for (const p of [a, b, c]) pos.push(...p);
      for (let i = 0; i < 3; i++) { nor.push(...(Array.isArray(n[0]) ? n[i] : n)); col.push(...color); }
    };
    // Mirrored copies need their triangles turned round.
    const face = (side, pts, ns, color) => {
      const flip = ([x, y, z]) => [x, y, z * side];
      const [a, b, c, d] = pts.map(flip);
      const [na, nb, nc, nd] = ns.map(flip);
      if (side > 0) { tri(a, b, c, [na, nb, nc], color); tri(a, c, d, [na, nc, nd], color); } else { tri(a, c, b, [na, nc, nb], color); tri(a, d, c, [na, nd, nc], color); }
    };
    // A turned surface through (z, r) points; each step has its own flat normal.
    const turn = (side, outline, color) => {
      for (let k = 0; k + 1 < outline.length; k++) {
        const [z0, r0] = outline[k];
        const [z1, r1] = outline[k + 1];
        const l = Math.hypot(z1 - z0, r1 - r0);
        const nr = (z1 - z0) / l;
        const nz = -(r1 - r0) / l;
        for (let i = 0; i < SIDES; i++) {
          const [c0, s0, c1, s1] = [i, i + 1].flatMap((j) => [Math.cos((2 * Math.PI * j) / SIDES), Math.sin((2 * Math.PI * j) / SIDES)]);
          face(side, [[r0 * c0, r0 * s0, z0], [r0 * c1, r0 * s1, z0], [r1 * c1, r1 * s1, z1], [r1 * c0, r1 * s0, z1]],
            [[nr * c0, nr * s0, nz], [nr * c1, nr * s1, nz], [nr * c1, nr * s1, nz], [nr * c0, nr * s0, nz]], color);
        }
      }
    };
    const pier = (side, z, top) => {
      const [w, d] = PIER_HALF;
      const at = [[w, d], [-w, d], [-w, -d], [w, -d]];
      const n = [[0, 0, 1], [-1, 0, 0], [0, 0, -1], [1, 0, 0]];
      at.forEach(([x, dz], i) => {
        const [x1, dz1] = at[(i + 1) % 4];
        face(side, [[x, FLOOR, z + dz], [x, top, z + dz], [x1, top, z + dz1], [x1, FLOOR, z + dz1]], Array(4).fill(n[i]), PIER);
      });
    };

    for (const side of [1, -1]) {
      turn(side, [[5.97, PIPE], [magnets.at(-1).z[1] + 6, PIPE]], STEEL);
      for (const magnet of magnets) {
        const { kind, z: [from, to], beam } = magnet;
        const R = radius(beam);
        const [a, b] = [from + 0.06, to - 0.06];
        const neck = [a + 0.22, b - 0.22];
        turn(side, [[Math.max(from - 0.13, 5.98), PIPE * 1.9], [a, PIPE * 1.9]], STEEL); // bellows
        turn(side, [[to, PIPE * 1.9], [to + 0.13, PIPE * 1.9]], STEEL);
        turn(side, [[a, PIPE], [a, R * 0.62], [neck[0], R], [neck[1], R], [b, R * 0.62], [b, PIPE]], SKIN[kind]);
        // Flanges, evenly spaced.
        const n = Math.max(1, Math.round((neck[1] - neck[0]) / 2.6));
        for (let i = 0; i <= n; i++) {
          const z = neck[0] + 0.05 + ((neck[1] - neck[0] - 0.1) * i) / n;
          turn(side, [[z - 0.035, R], [z - 0.035, R + 0.035], [z + 0.035, R + 0.035], [z + 0.035, R]], STEEL);
        }
        for (const { z, top } of piers(magnet)) pier(side, z, top);
      }
    }
    const g = new BufferGeometry();
    for (const [name, data] of [['position', pos], ['normal', nor], ['aColor', col]]) g.setAttribute(name, new BufferAttribute(new Float32Array(data), 3));
    super(g, new ShaderMaterial({
      uniforms: { ...light, uThere: there },
      vertexShader: /* glsl */ `
attribute vec3 aColor;
uniform mat4 uToLight;
uniform highp float uEnds;
varying vec3 vP, vEye, vN, vS, vColor;
${CAMERA_LOCAL}
void main() {
  vP = position;
  if (uEnds >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vP.xy *= 1.0 - uEnds; // out of the way of a view along the beam
  vN = normal;
  vColor = aColor;
  vEye = cameraLocal();
  vS = (uToLight * vec4(vP + normal * 0.03, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
}`,
      fragmentShader: /* glsl */ `
${LIGHT}
${BACKDROP}
uniform float uThere;
varying vec3 vP, vEye, vN, vS, vColor;
void main() {
  vec3 v = normalize(vEye - vP);
  vec3 n = normalize(vN);
  vec2 q = abs(vS.xy - 0.5);
  float sh = max(q.x, q.y) < 0.495 ? shadow(vS, 0.0016) : 1.0;
  float away = abs(vP.z) - 6.0;
  float under = mix(1.0, 0.35, smoothstep(0.0, -5.0, vP.y));
  vec3 c = shade(vP, n, v, vColor, 0.42, 0.55, sh, under);
  // The hall's light does not reach down the tunnel.
  c = mix(backdrop(-v), c, exp(-max(away, 0.0) / 17.0) * uThere);
  gl_FragColor = vec4(expose(c + haze(vEye, vP)), 1.0);
  gl_FragColor.rgb += grain();
}`,
    }));
    this.frustumCulled = false;
    this.there = there; // 0 lost in the dark … 1 as lit as it gets
  }
}
