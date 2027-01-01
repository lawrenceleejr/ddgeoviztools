// The two beams: a bunch of muons from each side, along z, that cross at the
// interaction point, and the flash when they do. Five quads, drawn twice: in full
// where nothing is in front, and faintly through the magnets and nozzles.
//
// Everything runs on the clock of the event (uFront): the beams are at z = ±uFront,
// so they arrive as it reaches zero and leave as fast as the particles they made.
import { AddEquation, BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, GreaterDepth, Group, LessEqualDepth, Mesh, OneFactor, ShaderMaterial, ZeroFactor } from 'three';
import { light, LIGHT, CAMERA_LOCAL } from './light.js';

// In a physics run there are far too many bunches to tell apart: `steady` light fills the
// beam pipe instead, and only the flash is left of a single crossing.

// Quad: 0 and 1 the trails of μ− (towards +z) and μ+, 2 and 3 their heads, 4 the flash.
const QUADS = 5;

export class Beams extends Group {
  steady = { value: 0 };
  long = { value: 9 }; // m of it on each side

  constructor() {
    super();
    const corner = [];
    const quad = [];
    const index = [];
    for (let q = 0; q < QUADS; q++) {
      for (const c of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { corner.push(...c, 0); quad.push(q); }
      index.push(...[0, 1, 2, 0, 2, 3].map((i) => i + 4 * q));
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(corner), 3));
    g.setAttribute('aQuad', new BufferAttribute(new Float32Array(quad), 1));
    g.setIndex(index);
    const material = (depthFunc, share) => new ShaderMaterial({
      uniforms: { ...light, uShare: { value: share }, uSteady: this.steady, uLong: this.long },
      depthFunc,
      side: DoubleSide, // a trail faces either way, depending on which way its beam goes
      vertexShader: /* glsl */ `
attribute float aQuad;
uniform float uFront, uSteady, uLong;
varying vec2 vQ;
varying float vQuad, vTrail;
${CAMERA_LOCAL}
void main() {
  vQ = position.xy;
  vQuad = aQuad;
  float way = mod(aQuad, 2.0) < 0.5 ? 1.0 : -1.0;
  vec3 head = aQuad > 3.5 ? vec3(0.0) : vec3(0.0, 0.0, way * uFront);
  if (uSteady > 0.0) head = vec3(0.0);
  vec3 eye = cameraLocal();
  float size = length(modelMatrix[0].xyz);
  float away = length(eye - head);
  vec3 p = head;
  // As wide on the screen from anywhere, so that nobody close by is blinded.
  float wide = min(away * 0.012, length(eye) * 0.014);
  // What a shutter would see: the faster, the longer.
  vTrail = 0.10 * (uFront < 0.0 ? sqrt(36.0 - 60.0 * uFront) : 6.0);
  if (aQuad < 1.5) {
    p.z += way * (uSteady > 0.0 ? position.y * uLong : (position.y * 0.5 - 0.5) * vTrail * 4.0);
    vec3 side = cross(vec3(0.0, 0.0, 1.0), eye - p);
    p += normalize(side + vec3(1e-5, 0.0, 0.0)) * position.x * wide;
  }
  vec4 at = modelViewMatrix * vec4(p, 1.0);
  if (aQuad > 1.5) at.xy += position.xy * size * (aQuad > 3.5 ? min(1.5, away * 0.083) : wide * 1.6);
  gl_Position = projectionMatrix * at;
  if (uSteady > 0.0 && aQuad > 1.5 && aQuad < 3.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  // Light in the air is not cut off by the wall right behind it.
  float nearer = min(aQuad > 3.5 ? 0.8 : 0.15, 0.5 * away) * size;
  vec4 front = projectionMatrix * vec4(at.xy, at.z + nearer, 1.0);
  gl_Position.z = front.z / front.w * gl_Position.w;
}`,
      fragmentShader: /* glsl */ `
${LIGHT}
uniform float uShare, uSteady, uLong;
varying vec2 vQ;
varying float vQuad, vTrail;
void main() {
  float r2 = dot(vQ, vQ);
  vec3 c;
  if (vQuad > 3.5) {
    float edge = max(1.0 - r2, 0.0);
    c = vec3(1.0, 0.86, 0.68) * (14.0 * exp(-r2 * 260.0) + 1.6 * exp(-r2 * 34.0) + 0.32 * exp(-r2 * 7.0)) * edge * edge * flash();
  } else if (uSteady > 0.0) {
    float x2 = vQ.x * vQ.x;
    c = mod(vQuad, 2.0) < 0.5 ? vec3(0.62, 0.78, 1.0) : vec3(1.0, 0.74, 0.55);
    // It trembles, quicker than one can follow.
    float run = 0.85 + 0.15 * sin(vQ.y * 26.0 - uTime * 31.0) * uKick;
    c *= (1.1 * exp(-x2 * 70.0) + 0.16 * exp(-x2 * 9.0)) * max(1.0 - x2, 0.0) * run * smoothstep(1.0, 0.7, abs(vQ.y)) * uSteady;
  } else {
    // Metres behind the head, and a spent beam that fades on its way out.
    float left = smoothstep(-9.0, -7.5, uFront) * exp(-max(uFront, 0.0) * 0.45) * smoothstep(9.0, 6.5, uFront);
    c = mod(vQuad, 2.0) < 0.5 ? vec3(0.62, 0.78, 1.0) : vec3(1.0, 0.74, 0.55);
    if (vQuad > 1.5) c *= (9.0 * exp(-r2 * 60.0) + 0.9 * exp(-r2 * 9.0)) * max(1.0 - r2, 0.0);
    else {
      float x2 = vQ.x * vQ.x;
      float back = (0.5 - 0.5 * vQ.y) * 4.0;
      c *= (4.0 * exp(-x2 * 70.0) + 0.5 * exp(-x2 * 9.0)) * max(1.0 - x2, 0.0) * exp(-back * 1.3) * (1.0 - 0.25 * back);
    }
    c *= left;
  }
  // Without the lens there is no glow around bright things, and no film to hold them.
  gl_FragColor = vec4((uPost > 0.5 ? c : 0.8 * (1.0 - exp(-0.5 * c))) * min(1.0, uLong > 9.0 ? 3.0 * uShare : uShare), 0.0); // from beside the magnets one would hardly see it in them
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
    for (const m of [new Mesh(g, material(LessEqualDepth, 1)), new Mesh(g, material(GreaterDepth, 0.32))]) {
      m.frustumCulled = false;
      m.renderOrder = 0.7;
      this.add(m);
    }
  }
}
