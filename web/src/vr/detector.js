// The detector: one buffer, one shader, one draw call.
import {
  BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, BufferAttribute,
  Mesh, ShaderMaterial, Vector2,
} from 'three';
import { light, LIGHT, CAMERA_LOCAL } from './light.js';
import info from './detector.json';

/** Fetch and unpack the mesh written by scripts/build-vr-model.mjs. */
export async function loadDetector(base, onProgress = () => {}) {
  // The version keeps any cache from pairing files of two deployments. The page's head asks for
  // the same address already (vite.config.js).
  const res = await fetch(`${base}vr/detector.bin?v=${info.version}`).then(ok);
  let got = 0; // not of content-length, which is of what the server has packed once more
  const counted = res.body.pipeThrough(new TransformStream({
    transform(chunk, c) {
      got += chunk.byteLength;
      onProgress(Math.min(1, got / info.bytes));
      c.enqueue(chunk);
    },
  }));
  const data = await new Response(counted.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if (data.byteLength !== info.vertices * info.stride + info.indices * 4) throw new Error('detector.bin does not match detector.json');
  return { info, data };
}

function ok(res) {
  if (!res.ok) throw new Error(`${res.url.split('/').pop()}: HTTP ${res.status}`);
  return res;
}

// Outer radius of each part, m.
const REACH = { beampipe: 0.03, nozzle: 0.6, vertex: 0.12, inner: 0.56, outer: 1.5, solenoid: 1.86, ecal: 2.13, hcal: 4.15, yoke: 5.9 };

export class Detector extends Mesh {
  constructor({ info, data }) {
    const g = new BufferGeometry();
    // Each number is the difference from the vertex before, each byte of it in a column of its own.
    const d = new Uint8Array(data);
    const { vertices: n, indices, stride } = info;
    // Two arrays by type: three.js would upload one that is seen through several views once for each.
    const place = new Int16Array(n * 4); // x y z, layer coordinate
    const look = new Uint8Array(n * 12); // normal, colour + line, part + sector + neighbour
    const index = new Uint32Array(indices);
    for (let c = 0; c < 4; c++) {
      const [low, high] = [2 * c * n, (2 * c + 1) * n];
      for (let i = 0, v = 0; i < n; i++) place[i * 4 + c] = v = (v + (d[low + i] | (d[high + i] << 8))) | 0;
    }
    for (let c = 0; c < 12; c++) {
      const from = (8 + c) * n;
      for (let i = 0, v = 0; i < n; i++) look[i * 12 + c] = v += d[from + i];
    }
    const from = n * stride;
    for (let i = 0, v = 0; i < indices; i++) {
      const k = from + i;
      index[i] = v = (v + (d[k] | (d[k + indices] << 8) | (d[k + 2 * indices] << 16) | (d[k + 3 * indices] << 24))) | 0;
    }
    g.setAttribute('aPlace', new BufferAttribute(place, 4, true));
    const lookBuf = new InterleavedBuffer(look, 12);
    g.setAttribute('aNormal', new InterleavedBufferAttribute(lookBuf, 3, 0, false));
    g.setAttribute('aColor', new InterleavedBufferAttribute(lookBuf, 4, 4, true));
    g.setAttribute('aPart', new InterleavedBufferAttribute(lookBuf, 3, 8, false));
    g.setIndex(new BufferAttribute(index, 1));

    const uniforms = {
      ...light,
      uFinish: { value: new Float32Array(info.groups.flatMap((g) => FINISH[g.id].slice(0, 3))) },
      uTint: { value: new Float32Array(info.groups.flatMap((g) => FINISH[g.id].slice(3))) },
      uExtent: { value: info.extent },
      uUMax: { value: info.uMax },
      uCut: { value: new Vector2(0, 6) }, // first removed sector, how many
      uShow: { value: new Float32Array(info.groups.length).fill(1) },
      uApart: { value: new Float32Array(info.groups.length) }, // 0 together … 1 taken apart
      uLit: { value: new Float32Array(info.groups.length).fill(1) }, // 0 dark … 1 lit
    };
    super(g, new ShaderMaterial({ uniforms, vertexShader: VERT(info), fragmentShader: FRAG }));
    this.info = info;
    this.uniforms = uniforms;
    this.shadowShader = SHADOW_VERT(info);
    this.frustumCulled = false; // it is always in view; skip the bounds work
  }

  /** Remove `deg` degrees of azimuth starting at phi = 0 (multiples of 15). */
  setCut(deg) {
    this.uniforms.uCut.value.set(0, Math.round((deg / 360) * this.info.sectors));
    light.uWedge.value = (deg / 180) * Math.PI;
  }

  setVisible(i, on) { this.setPart(i, 0, on ? 1 : 0); }

  /** Take part `i` apart, and bring it out of the dark. Returns whether that changed anything. */
  setPart(i, apart, lit) {
    const { uShow, uApart, uLit } = this.uniforms;
    if (uApart.value[i] === Math.fround(apart) && uShow.value[i] * uLit.value[i] === Math.fround(lit)) return false;
    uApart.value[i] = apart;
    uShow.value[i] = lit > 0 ? 1 : 0;
    uLit.value[i] = lit > 0 ? lit : 1;
    light.uOuter.value = Math.max(0.05, ...this.info.groups.map((g, k) => uShow.value[k] * uLit.value[k] * REACH[g.id]));
    return true;
  }
}

// How each part takes the light: roughness, metalness, thin film (the sheen of
// a silicon wafer), then a tint over the model's own colour. Dark and close in
// tone, so the event's bright metal stands out without needing colour.
const FINISH = {
  beampipe: [0.20, 0.9, 0, 0.95, 0.93, 0.90],
  nozzle: [0.44, 0.45, 0, 0.42, 0.40, 0.39],
  vertex: [0.24, 0.6, 1, 1.00, 0.88, 0.76],
  inner: [0.28, 0.5, 1, 0.92, 0.80, 0.68],
  outer: [0.30, 0.5, 1, 0.86, 0.75, 0.65],
  solenoid: [0.27, 0.75, 0, 0.72, 0.86, 1.00],
  ecal: [0.38, 0.55, 0, 0.50, 0.32, 0.40],
  hcal: [0.40, 0.6, 0, 0.42, 0.41, 0.45],
  yoke: [0.42, 0.45, 0, 0.27, 0.27, 0.28],
};

// How far the pieces of each part move when it is taken apart, m: the staves of
// a barrel outwards; its ends along the beam, by a distance and a share of
// their own z, which spreads a set of disks; the barrel along the beam, layer
// by layer in a tracker. Chosen so that nothing passes through anything else.
const SPREAD = {
  beampipe: [0, 0, 0, 0],
  nozzle: [0.9, 2.6, 4.3, 0], // its three layers, outside in: each slides out from within the last
  vertex: [0, 0.15, 0.55, 0.10],
  inner: [0, 0.6, 0.55, 0.5],
  outer: [0, 0.9, 0.55, 1.25],
  solenoid: [0, 0, 0, 5.2],
  ecal: [0.9, 1.5, 0, 0],
  hcal: [1.3, 1.9, 0, 0],
  yoke: [1.5, 2.2, 0, 0],
};
const MIDDLE = { vertex: 1.5, inner: 1, outer: 1 }; // the layer that stays

const COMMON = ({ sectors, groups }) => /* glsl */ `
attribute vec4 aPlace; // position as a fraction of uExtent, layer coordinate
attribute vec3 aPart;  // part, sector + 32 × piece, neighbour sector of a section face (or 255)
uniform float uExtent, uEnds;
uniform vec2 uCut;
uniform float uShow[${groups.length}], uApart[${groups.length}], uLit[${groups.length}];
const vec4 SPREAD[${groups.length}] = vec4[](${groups.map((g) => `vec4(${SPREAD[g.id].map((x) => x.toFixed(2)).join(', ')})`).join(', ')});
const float MIDDLE[${groups.length}] = float[](${groups.map((g) => (MIDDLE[g.id] ?? 0).toFixed(1)).join(', ')});
const int NOZZLE = ${groups.findIndex((g) => g.id === 'nozzle')};
int part() { return int(aPart.x + 0.5); }
float piece() { return floor(aPart.y / 32.0); }
float sector() { return aPart.y - 32.0 * piece(); }
// The ends of the detector open like a fan, for the view along the beam.
bool away(float s) { return piece() > 0.5 && piece() < 2.5 && s < uEnds * ${sectors}.0; }
bool kept(float s) { return !away(s) && mod(s - uCut.x + ${sectors}.0, ${sectors}.0) >= uCut.y; }
bool visible() {
  // A section face shows only where its own side is kept and the other is cut.
  if (uShow[part()] < 0.5) return false;
  if (part() == NOZZLE) return uEnds < 1.0; // solid cones, never cut open
  if (!kept(sector())) return false;
  // ... or, once the staves have parted, between one stave and the next.
  return aPart.z > 254.0 || !kept(aPart.z)
    || (uApart[part()] > 0.0 && piece() < 0.5 && SPREAD[part()].x > 0.0 && floor(sector() / 2.0) != floor(aPart.z / 2.0));
}
/** Where this vertex is: at home, or out with its piece. */
vec3 placed() {
  vec3 p = aPlace.xyz * uExtent;
  float a = uApart[part()];
  if (part() == NOZZLE) p.xy *= 1.0 - uEnds;
  if (a <= 0.0) return p;
  vec4 by = SPREAD[part()];
  float dark = max(0.0, 1.0 - uLit[part()]);
  float far = a * a * (3.0 - 2.0 * a) + 0.25 * dark; // they arrive from a little further out
  float k = piece();
  if (part() == NOZZLE) {
    // The outer layer is home first and the core last; none ever overtakes.
    float out_ = k < 2.5 ? by.x * smoothstep(0.55, 1.0, a) : k < 4.5 ? by.y * smoothstep(0.28, 0.85, a) : by.z * smoothstep(0.0, 0.6, a);
    p.z += (mod(k, 2.0) < 0.5 ? 1.0 : -1.0) * (out_ + dark);
    return p;
  }
  if (k > 2.5) p.z += (k - 3.0 - MIDDLE[part()]) * by.w * far;
  else if (k > 0.5) p.z += (k > 1.5 ? 1.0 : -1.0) * (by.y + by.z * abs(p.z)) * far;
  else if (by.x > 0.0) {
    // Two sectors make a stave. They go one after another, around the barrel.
    float s = floor(sector() / 2.0);
    float late = mod(s * 7.0, 12.0) / 12.0 * 0.35;
    float phi = (s + 0.5) * ${((2 * Math.PI) / (sectors / 2)).toFixed(6)};
    p.xy += vec2(cos(phi), sin(phi)) * by.x * (smoothstep(late, late + 0.65, a) + 0.25 * dark);
  } else p.z += by.w * far;
  return p;
}`;

const SHADOW_VERT = (info) => /* glsl */ `
${COMMON(info)}
uniform mat4 uClip;
void main() {
  gl_Position = visible() ? uClip * vec4(placed(), 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

const VERT = (info) => /* glsl */ `
${COMMON(info)}
attribute vec3 aNormal;
attribute vec4 aColor; // rgb, line width as a fraction of one layer
uniform float uUMax;
uniform vec3 uFinish[${info.groups.length}], uTint[${info.groups.length}];
uniform mat4 uToLight;
varying vec3 vP, vEye, vN, vS, vColor;
varying vec3 vFinish;
varying float vLine, vU, vLit;
${CAMERA_LOCAL}
void main() {
  if (!visible()) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // whole triangle collapses
  vP = placed();
  vLit = uLit[part()];
  gl_Position = projectionMatrix * modelViewMatrix * vec4(vP, 1.0);
  vEye = cameraLocal();
  // Signed bytes arrive as 0..255.
  vN = normalize(aNormal - 256.0 * step(127.5, aNormal));
  vS = (uToLight * vec4(vP + vN * 0.02, 1.0)).xyz;
  vFinish = uFinish[part()];
  vColor = pow(aColor.rgb, vec3(2.2)) * uTint[part()];
  vLine = aColor.a;
  // The layer coordinate shares the signed position buffer.
  float u = floor(aPlace.w * 32767.0 + 0.5);
  vU = (u < 0.0 ? u + 65536.0 : u) / 65535.0 * uUMax;
}`;

const FRAG = /* glsl */ `
${LIGHT}
uniform sampler2D uSkin;
varying vec3 vP, vEye, vN, vS, vColor;
varying vec3 vFinish;
varying float vLine, vU, vLit;
void main() {
  // Share of this pixel covered by layer lines, integrated exactly over its
  // footprint, so 5 mm layers fade to their mean tone instead of shimmering.
  float w = max(fwidth(vU), 1e-4);
  vec2 e = vU + vec2(-0.5, 0.5) * w;
  vec2 f = floor(e) * vLine + min(fract(e), vLine);
  float line = clamp((f.y - f.x) / w, 0.0, 1.0);
  // A box filter still beats against the pixel grid near one line per pixel.
  line = mix(line, vLine, smoothstep(0.25, 0.7, w));

  vec3 n = normalize(vN);
  if (uFine > 0.5) { // a uniform, so the derivatives below are well defined
    float crisp = (1.0 - smoothstep(0.05, 0.22, w)) * step(0.001, vLine);
    // Round the edges of each plate, so it catches the light like a real one.
    vec3 px = dFdx(vP), py = dFdy(vP);
    vec3 g = cross(py, n) * dFdx(vU) + cross(n, px) * dFdy(vU);
    float x = (fract(vU) - vLine) / (1.0 - vLine); // 0..1 across a plate
    float edge = smoothstep(0.14, 0.0, 1.0 - x) - smoothstep(0.14, 0.0, x) * step(0.0, x);
    n = normalize(n + g * inversesqrt(dot(g, g) + 1e-20) * sign(dot(cross(px, py), n)) * edge * 0.75 * crisp);
  }
  vec3 v = normalize(vEye - vP);
  float rough = vFinish.x;
  if (uFine > 1.9) {
    // Brushed metal, seen from close by.
    float r = length(vP.xy);
    vec2 uv = abs(vN.z) > 0.7 ? vP.xy : abs(dot(vN.xy, vP.xy)) > 0.7 * r ? vec2(vP.z, atan(vP.y, vP.x) * r) : vec2(r, vP.z);
    vec2 mark = texture(uSkin, uv * 1.3).rg * 2.0 - 1.0;
    float wide = texture(uSkin, uv * 0.21).g * 2.0 - 1.0;
    vec3 across = abs(vN.z) > 0.7 ? vec3(1.0, 0.0, 0.0) : abs(dot(vN.xy, vP.xy)) > 0.7 * r ? vec3(0.0, 0.0, 1.0) : vec3(vP.xy / max(r, 1e-3), 0.0);
    n = normalize(n + across * mark.x * 0.035);
    rough *= 1.0 + 0.16 * mark.x + 0.10 * wide + 0.08 * mark.y;
    // A normal that turns within a pixel would glitter as the head moves: take a rougher surface.
    vec3 nx = dFdx(n), ny = dFdy(n);
    rough = sqrt(rough * rough + min(0.35 * (dot(nx, nx) + dot(ny, ny)), 0.12));
  }
  float occ = baked(vP, normalize(vN), reflect(-v, n), rough, open(vP, normalize(vN)));
  float sh = 0.0;
  vec2 q = abs(vS.xy - 0.5); // pieces can leave the shadow map
  if (dot(vN, uKey) > 0.0) sh = max(q.x, q.y) < 0.495 ? shadow(vS, 0.0016) : 1.0;
  vec3 albedo = vColor;
  if (vFinish.z * uFine > 0.5) {
    // Interference in the wafer's oxide: the hue turns with the viewing angle.
    float path = 1.15 * sqrt(1.0 - 0.45 * (1.0 - pow(abs(dot(n, v)), 2.0)));
    albedo *= 1.0 + vec3(0.22, 0.14, 0.26) * cos(6.2832 * (path * vec3(1.0, 1.18, 1.42) + vec3(0.30, 0.05, -0.30)));
  }
  vec3 c = shade(vP, n, v, albedo, rough, vFinish.y, sh, occ) * (1.0 - 0.72 * line) * vLit * (1.0 + 0.9 * uEnds);
  gl_FragColor = vec4(expose(c + haze(vEye, vP)), 1.0);
  gl_FragColor.rgb += grain();
}`;
