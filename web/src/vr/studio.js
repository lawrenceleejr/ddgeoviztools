// The room: a polished floor the detector is let into, warm darkness around it,
// and dust that shows where the light falls.
import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, Points, ShaderMaterial, BackSide, AdditiveBlending, CircleGeometry, SphereGeometry } from 'three';
import { light, LIGHT, CAMERA_LOCAL, KEY_DIRECTION, SHAFTS } from './light.js';

const glsl = (a) => `vec3(${[...a].map((x) => x.toFixed(5)).join(', ')})`;

const toDetector = { value: new Matrix4() };
const pit = { value: 1 }; // the floor is open around the detector

export const BACKDROP = /* glsl */ `
vec3 backdrop(vec3 d) {
  if (uPaint > 0.5) return vec3(0.0);
  float up = d.y;
  vec3 c = mix(vec3(0.0155, 0.0145, 0.0145), vec3(0.0050, 0.0050, 0.0055), smoothstep(-0.05, 0.75, up));
  // The wall behind the detector catches a little of the rim light.
  return c + vec3(0.036, 0.034, 0.034) * exp(-4.0 * dot(d - vec3(-0.80, 0.10, -0.59), d - vec3(-0.80, 0.10, -0.59)));
}`;

const FLOOR = new ShaderMaterial({
  uniforms: { ...light, uToDetector: toDetector, uPit: pit },
  vertexShader: /* glsl */ `
uniform mat4 uToDetector, uToLight;
varying vec3 vP, vEye, vS;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = (uToDetector * w).xyz;
  vEye = (uToDetector * vec4(cameraPosition, 1.0)).xyz;
  vS = (uToLight * vec4(vP, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
  fragmentShader: /* glsl */ `
${LIGHT}
${BACKDROP}
uniform float uPit;
varying vec3 vP, vEye, vS;
void main() {
  // Where the floor meets the detector it opens to fit it, with a brass edge.
  float half2 = 5.93 * 5.93 - vP.y * vP.y;
  float trim = 0.0;
  if (half2 > 0.0 && uPit > 0.5) {
    vec2 e = abs(vP.xz) - vec2(sqrt(half2) + 0.10, 6.07);
    float gap = max(e.x, e.y);
    // ... and a trench for the machine, where it runs at floor level.
    float trench = 0.66 * 0.66 - vP.y * vP.y;
    if (trench > 0.0) gap = min(gap, abs(vP.x) - sqrt(trench) - 0.10);
    if (gap < 0.0) discard;
    trim = 1.0 - smoothstep(0.05, 0.05 + max(fwidth(gap), 0.004), gap);
  }
  if (uPaint > 0.5) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } // the collision does not light the floor
  vec3 v = normalize(vEye - vP);
  float r = length(vP.xz);
  float sh = r < 14.0 ? shadow(vS, 0.012) : 1.0; // the map ends there
  float lamp = uLamp * exp(-length(vEye - vP) / 5.0);
  float pool = max(exp(-r * r / 210.0), 0.6 * lamp);
  // Contact: the floor darkens where the body stands close above it.
  float near = smoothstep(9.0, 4.0, length(vP.xz * vec2(1.0, 0.8)) + max(-vP.y - 5.9, 0.0));
  float occ = 1.0 - 0.7 * near * step(5.9, -vP.y);
  vec3 stone = mix(vec3(0.054, 0.051, 0.050), vec3(0.75, 0.52, 0.30), trim);
  vec3 c = shade(vP * 4.0 + vec3(0.0, 99.0, 0.0), vec3(0.0, 1.0, 0.0), v, stone, mix(0.30, 0.34, trim), trim, sh, occ) * pool;
  c = mix(backdrop(-v), c, max(smoothstep(30.0, 9.0, r), lamp));
  c += haze(vEye, vP);
  gl_FragColor = vec4(expose(c), 1.0);
  gl_FragColor.rgb += grain();
}`,
});

const DOME = new ShaderMaterial({
  uniforms: { ...light, uToDetector: toDetector },
  side: BackSide,
  depthWrite: false,
  vertexShader: /* glsl */ `
uniform mat4 uToDetector;
varying vec3 vP, vEye;
void main() {
  vP = (uToDetector * vec4(cameraPosition + position, 1.0)).xyz;
  vEye = (uToDetector * vec4(cameraPosition, 1.0)).xyz;
  // It is infinitely far away, so it is always seen in perspective, even in a parallel view.
  vec3 e = mat3(viewMatrix) * position;
  mat4 m = projectionMatrix;
  gl_Position = vec4(m[0][0] * e.x + m[2][0] * e.z, m[1][1] * e.y + m[2][1] * e.z, 0.0, -e.z);
  gl_Position.z = gl_Position.w * 0.99999; // behind everything, so it only fills what is left
}`,
  fragmentShader: /* glsl */ `
${LIGHT}
${BACKDROP}
varying vec3 vP, vEye;
void main() {
  vec3 d = normalize(vP - vEye);
  gl_FragColor = vec4(expose(backdrop(d) + haze(vEye, vEye + d * 40.0)), 1.0);
  gl_FragColor.rgb += grain();
}`,
});

const DUST = new ShaderMaterial({
  uniforms: light,
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  vertexShader: /* glsl */ `
uniform float uTime, uHaze, uWedge;
attribute vec3 aSeed;
varying float vLit;
${CAMERA_LOCAL}
uniform vec3 uKey;
float beam(vec3 p, vec3 at, float w) {
  vec3 q = p - at;
  q -= uKey * dot(q, uKey);
  return exp(-0.5 * dot(q, q) / (w * w));
}
void main() {
  vec3 p = position + 0.12 * sin(uTime * (0.05 + 0.09 * aSeed) + 40.0 * aSeed.yzx);
  float lit = ${SHAFTS.map((b) => `${b.power.toFixed(2)} * beam(p, ${glsl(b.at)}, ${b.width.toFixed(3)})`).join(' + ')};
  float phi = atan(p.y, p.x);
  float inside = step(0.02, phi) * step(phi, uWedge - 0.02);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float near = smoothstep(0.15, 0.6, -mv.z);
  // Motes glint as they turn.
  float glint = 0.45 + 0.55 * pow(0.5 + 0.5 * sin(uTime * (0.4 + aSeed.x) + 60.0 * aSeed.y), 4.0);
  vLit = lit * inside * near * glint * uHaze;
  gl_Position = vLit < 0.02 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
  gl_PointSize = clamp(0.0035 * projectionMatrix[1][1] * 1000.0 * length(modelMatrix[0].xyz) / -mv.z, 1.5, 5.0);
}`,
  fragmentShader: /* glsl */ `
varying float vLit;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  gl_FragColor = vec4(vec3(1.0, 0.88, 0.72) * vLit * smoothstep(0.5, 0.0, length(q)) * 0.32, 1.0);
  #include <colorspace_fragment>
}`,
});

export class Studio extends Group {
  constructor(world) {
    super();
    this.floor = new Mesh(new CircleGeometry(40, 48).rotateX(-Math.PI / 2), FLOOR);
    this.dome = new Mesh(new SphereGeometry(60, 24, 16), DOME);
    this.dome.renderOrder = 0.5;
    this.add(this.floor, this.dome);

    // Dust belongs to the detector, so it is placed in its coordinates.
    const n = 700;
    const at = new Float32Array(n * 3);
    const seed = new Float32Array(n * 3);
    let s = 7;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < n; i++) {
      const { at: [x, y, z], width: w } = SHAFTS[i % SHAFTS.length];
      const t = rnd() * 6;
      const j = () => (rnd() + rnd() - 1) * 1.8 * w;
      at.set([x + KEY_DIRECTION.x * t + j(), y + KEY_DIRECTION.y * t + j(), z + KEY_DIRECTION.z * t + j()], i * 3);
      seed.set([rnd(), rnd(), rnd()], i * 3);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(at, 3));
    g.setAttribute('aSeed', new BufferAttribute(seed, 3));
    this.dust = new Points(g, DUST);
    this.dust.renderOrder = 0.6;
    world.add(this.dust);
    for (const m of [this.floor, this.dome, this.dust]) m.frustumCulled = false;
  }

  /** `on` is false over passthrough: the user's own room is the studio. */
  haze = true; // light and dust in the air

  setRoom(on, floorY) {
    this.visible = on;
    this.floor.position.y = floorY;
    this.breathe(this.clear);
  }

  clear = 0; // 1 when there is no time to draw what is in the air

  breathe(clear) {
    this.clear = clear;
    const air = this.visible && this.haze ? 1 - clear : 0;
    this.dust.visible = air > 0;
    light.uHaze.value = air;
  }

  /** Close the floor under a detector that hangs in the air. */
  setPit(open) { pit.value = open ? 1 : 0; }

  follow(worldMatrix) { toDetector.value.copy(worldMatrix).invert(); }
}
