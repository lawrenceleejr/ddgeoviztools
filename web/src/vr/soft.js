// Soft collisions during a physics run. In reality nearly every crossing of the beams
// makes a few pions of low energy. A handful of such sprays, each shown again and again
// at another angle, stand for them: short streaks that leave the collision, curl in the
// field and are gone. Like the background they are not kept.
import {
  AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, Mesh, OneFactor, ShaderMaterial, ZeroFactor,
} from 'three';
import { parseEvent } from './event.js';
import { Event, seedWith } from './generate.js';
import { light, CAMERA_LOCAL } from './light.js';

const SPRAYS = 14;
const LONGEST = 3.4; // m of a track that is drawn
const BEND = 0.2; // rad from one point to the next: they are gone too soon to look closer

export class Soft extends Mesh {
  constructor() {
    const pos = []; const axis = []; const arc = []; const which = []; const index = [];
    seedWith(7);
    for (let n = 0; n < SPRAYS; n++) {
      const e = new Event('', '');
      e.soft(4 + (n % 5));
      const chance = Math.random();
      for (const { pts, dirs } of parseEvent(e.json(0)).lines) {
        let s = 0; let from = 0; // the last point that was taken
        for (let i = 0; i < pts.length && s < LONGEST; i++) {
          if (i && i < pts.length - 1 && dirs[i + 1].angleTo(dirs[from]) < BEND && pts[i + 1].distanceTo(pts[from]) < 0.3) continue;
          if (i) {
            s += pts[i].distanceTo(pts[from]);
            from = i;
            const at = arc.length / 2;
            index.push(at - 2, at - 1, at, at, at - 1, at + 1);
          }
          for (const edge of [-1, 1]) { pos.push(...pts[i]); axis.push(...dirs[i]); arc.push(s, edge); which.push(n / SPRAYS, chance); }
        }
      }
    }
    const g = new BufferGeometry();
    for (const [name, list, size] of [['position', pos, 3], ['aAxis', axis, 3], ['aArc', arc, 2], ['aWhich', which, 2]]) g.setAttribute(name, new BufferAttribute(new Float32Array(list), size));
    g.setIndex(index);
    const uniforms = { ...light, uAge: { value: 0 }, uFrom: { value: 0 }, uStop: { value: 1e9 } };
    super(g, new ShaderMaterial({
      uniforms,
      side: DoubleSide,
      vertexShader: /* glsl */ `
attribute vec3 aAxis;
attribute vec2 aArc;   // m from the collision, which edge
attribute vec2 aWhich; // which spray, from 0 to 1; a random number
uniform highp float uAge, uFrom, uStop;
varying float vArc, vAcross, vAge;
${CAMERA_LOCAL}
void main() {
  float period = 1.3 + 0.7 * aWhich.y;
  float phase = aWhich.x * period;
  float n = floor((min(uAge, uStop) + phase) / period);
  float born = n * period - phase;
  vAge = uAge - born;
  if (born < uFrom || vAge > 1.1) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // Each time turned about the beam, and often the other way round.
  float turn = 6.2832 * fract(sin(n * 12.9 + aWhich.x * 78.2) * 437.5);
  float c = cos(turn), s = sin(turn);
  mat3 m = mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0);
  vec3 p = m * position;
  float far = -(modelViewMatrix * vec4(p, 1.0)).z / length(modelMatrix[0].xyz);
  vec3 side = cross(m * aAxis, normalize(cameraLocal() - p));
  p += normalize(side + vec3(1e-5, 0.0, 0.0)) * aArc.y * max(0.002, far * 0.0011);
  vArc = aArc.x;
  vAcross = aArc.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`,
      fragmentShader: /* glsl */ `
uniform float uPost;
varying float vArc, vAcross, vAge;
void main() {
  float tip = vAge * 5.0;
  if (vArc > tip) discard;
  float x = 1.0 - vAcross * vAcross;
  vec3 c = vec3(0.62, 0.78, 1.0) * x * (0.20 + 1.1 * exp((vArc - tip) * 5.0)) * exp((vArc - tip) * 0.9) * (1.0 - smoothstep(0.6, 1.1, vAge));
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
    }));
    this.uniforms = uniforms;
    this.frustumCulled = false;
    this.renderOrder = 0.66;
    this.visible = false;
  }

  update({ clock, since, until }, there) {
    this.visible = there && clock < until + 1.2;
    Object.assign(this.uniforms.uAge, { value: clock });
    Object.assign(this.uniforms.uFrom, { value: since });
    Object.assign(this.uniforms.uStop, { value: until });
  }
}
