// The studio: one set of lights for everything on the page. All shading is done
// in the detector's own coordinates (metres, z along the beam, opening towards
// +x +y), so the lights travel with the model at any scale.
//
// Built for a headset: one forward pass, no screen-space effects. The key
// light's shadows come from a map that is redrawn only when the detector
// changes, and the light shafts are integrated in closed form. In a headset there is
// more: shadows that soften with distance, and light that is baked (bake.js).
import {
  DepthTexture, LessEqualCompare, LinearFilter, Matrix3, Matrix4, Mesh, NearestFilter, OrthographicCamera, RedFormat,
  Scene, ShaderMaterial, UnsignedIntType, Vector3, WebGLRenderTarget, DoubleSide, HalfFloatType, LinearMipmapLinearFilter, DataTexture, RepeatWrapping,
} from 'three';

const KEY = new Vector3(0.56, 0.66, 0.5).normalize();
// In a headset one walks around the detector and sees its depth, so there the lamp stands
// higher and the parts throw shadows over one another.
const HIGH = new Vector3(0.40, 0.80, 0.52).normalize();

// Light in the air: where each soft shaft crosses the detector, its width (the
// sigma of a Gaussian, m) and its share. Wide enough to overlap, so they read
// as light falling into the opening and not as beams.
export const SHAFTS = [
  { at: [0.6, 0.55, -2.3], width: 0.8, power: 0.8 },
  { at: [0.35, 0.35, 0.1], width: 1.05, power: 1.0 },
  { at: [0.6, 0.55, 2.4], width: 0.7, power: 0.7 },
];
export const KEY_DIRECTION = KEY;
const SHADOW_SIZE = 2048;
export const SHADOW_HALF = 8.7; // m; the detector's corners are 8.4 m from its centre

const target = new WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, {
  format: RedFormat, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false,
});
target.depthTexture = new DepthTexture(SHADOW_SIZE, SHADOW_SIZE, UnsignedIntType);
target.depthTexture.compareFunction = LessEqualCompare;
target.depthTexture.minFilter = LinearFilter;
target.depthTexture.magFilter = LinearFilter;

// How near to the lamp the first surface is, as exp(-40 z): averaged over a patch
// that favours the nearest, which is what throws the shadow.
const block = new WebGLRenderTarget(512, 512, { type: HalfFloatType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });

/** The baked light: a grid of n³ places in a cube of ±half m, laid out as tiles. */
export const GRID = { n: 80, tiles: 9, half: 6.4 };

// Detector coordinates → shadow map (0..1). Orthographic, so it interpolates.
const toLight = new Matrix4();
export const KEY_CAMERA = new OrthographicCamera(-SHADOW_HALF, SHADOW_HALF, SHADOW_HALF, -SHADOW_HALF, 1, 30);

/** What tools leave on metal: r the brushing, along v; g wide smudges. It repeats, and has
 *  mipmaps, so from further away it is gone and never shimmers. It takes 0.2 s to make, and
 *  only the app's icon uses it (scripts/make-icon.mjs). */
export function skin() {
  const N = 256;
  let s = 11;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const wrap = (i) => (i + N) % N;
  const blur = (a, rx, ry) => { // box sums, twice
    for (const [r, dx, dy] of [[rx, 1, 0], [ry, 0, 1], [rx, 1, 0], [ry, 0, 1]]) {
      const out = new Float32Array(N * N);
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let sum = 0;
        for (let k = -r; k <= r; k++) sum += a[wrap(j + k * dy) * N + wrap(i + k * dx)];
        out[j * N + i] = sum / (2 * r + 1);
      }
      a = out;
    }
    const most = a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    return a.map((x) => x / most);
  };
  const white = () => Float32Array.from({ length: N * N }, () => rnd() * 2 - 1);
  const [brush, smudge] = [blur(white(), 0, 14), blur(white(), 10, 10)];
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) data.set([128 + 127 * brush[i], 128 + 127 * smudge[i], 0, 255], i * 4);
  const t = new DataTexture(data, N, N);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Shared by reference: set a value once and every material sees it. */
export const light = {
  uShadow: { value: target.depthTexture },
  uBlock: { value: block.texture },
  uGrid: { value: null },
  uSkin: { value: null }, // fine marks on metal: skin(), for the icon
  uBaked: { value: 0 }, // 1 when the grid is ready
  uToLight: { value: new Matrix4() },
  uKey: { value: new Vector3() }, // towards the key light
  uKeyFrame: { value: new Matrix3() }, // and its own axes
  uWedge: { value: Math.PI / 2 }, // opening angle
  uOuter: { value: 5.9 }, // radius of the outermost part shown
  uHaze: { value: 1 }, // light in the air; 0 over passthrough
  uFine: { value: 1 }, // 1.8 in a headset; 2 with finer shadows and brushed metal, for the icon; 0 sheds the costly half of the shading
  uPost: { value: 0 }, // 1 when a lens pass does the tone mapping
  uFront: { value: 1e9 }, // how far the event has spread, m; before it, how far the beams have to go, negative
  uKick: { value: 1 }, // 0 for people who asked for less motion: no flash
  uNear: { value: 1 }, // the flash is for the eye at home; less of it for one close by, down to 0
  uEnds: { value: 0 }, // 1 when both ends of the detector are out of the way, for the view along the beam
  uPaint: { value: 0 }, // 1 to draw only what surfaces make of light from the collision (plate.js)
  uTime: { value: 0 },
};

/** Vertex helper: the camera in detector coordinates (rotation + uniform scale). */
export const CAMERA_LOCAL = /* glsl */ `
vec3 cameraLocal() {
  vec3 d = cameraPosition - modelMatrix[3].xyz;
  return (d * mat3(modelMatrix)) / dot(modelMatrix[0].xyz, modelMatrix[0].xyz);
}`;

// A light's own axes as columns: reflections are tested in its frame.
const axes = (n) => {
  const u = new Vector3(n.z, 0, -n.x).normalize();
  return [u, new Vector3().crossVectors(n, u), n].flatMap((a) => a.toArray());
};
const frame = (n) => `mat3(${axes(n).map((a) => a.toFixed(5)).join(', ')})`;

function aim(key) {
  const cam = KEY_CAMERA;
  cam.position.copy(key).multiplyScalar(15);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  toLight.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  light.uToLight.value.makeTranslation(0.5, 0.5, 0.5).scale(new Vector3(0.5, 0.5, 0.5)).multiply(toLight);
  light.uKey.value.copy(key);
  light.uKeyFrame.value.fromArray(axes(key));
}
aim(KEY);
const FILL = new Vector3(0.7071, 0.1294, -0.6952);
const RIM = new Vector3(-0.6509, 0.5859, -0.4826);
const v3 = (v) => `vec3(${v.x.toFixed(5)}, ${v.y.toFixed(5)}, ${v.z.toFixed(5)})`;

export const LIGHT = /* glsl */ `
uniform highp sampler2DShadow uShadow;
uniform highp sampler2D uBlock, uGrid;
uniform float uBaked, uWedge, uOuter, uHaze, uFine, uPost, uFront, uKick, uNear, uEnds, uPaint, uTime;

uniform vec3 uKey;
uniform mat3 uKeyFrame;
const vec3 FILL = ${v3(FILL)};
const vec3 RIM = ${v3(RIM)};
const mat3 FILL_M = ${frame(FILL)};
const mat3 RIM_M = ${frame(RIM)};
const vec3 KEY_C = vec3(1.0, 0.885, 0.745) * 3.1;
const vec3 FILL_C = vec3(0.66, 0.74, 0.90) * 0.52;
const vec3 RIM_C = vec3(1.0, 0.95, 0.88) * 1.9;
const vec3 SKY = vec3(0.092, 0.096, 0.106);
const vec3 GROUND = vec3(0.040, 0.035, 0.032);

// What the shader of a surface may know about its reflections: how much of the room they
// see (or less than 0), and the light from the surfaces around.
float gClear = -1.0;
vec3 gBounce = vec3(0.0);

float noise() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }

vec4 grid(vec3 q, float side) {
  const float N = ${GRID.n}.0, T = ${GRID.tiles}.0;
  float z = clamp(q.z - 0.5, 0.0, N - 1.001);
  vec2 k = vec2(floor(z), floor(z) + 1.0);
  vec2 at = clamp(q.xy, 0.5, N - 0.5) + vec2(side * N * T, 0.0);
  vec2 size = vec2(2.0 * N * T, N * T);
  return mix(texture(uGrid, (at + N * vec2(mod(k.x, T), floor(k.x / T))) / size),
             texture(uGrid, (at + N * vec2(mod(k.y, T), floor(k.y / T))) / size), z - k.x);
}

/** How much of the room this surface sees, from the baked light where there is any. */
float baked(vec3 p, vec3 n, vec3 r, float rough, float plain) {
  if (uBaked <= 0.0) return plain;
  vec3 q = p + n * 0.15; // clear of its own cell
  vec3 e = abs(q);
  float use = uBaked * (1.0 - uEnds) * smoothstep(${GRID.half.toFixed(1)}, ${(GRID.half - 0.3).toFixed(1)}, max(e.x, max(e.y, e.z)));
  if (use <= 0.0) return plain;
  q = (q / ${(2 * GRID.half).toFixed(1)} + 0.5) * ${GRID.n}.0;
  vec4 see = grid(q, 0.0);
  float occ = clamp(see.w + 2.0 * dot(see.xyz, n), 0.0, 1.0);
  gClear = mix(mix(plain, 1.0, 0.25), smoothstep(0.12, 0.75 - 0.2 * rough, see.w + 2.6 * dot(see.xyz, r)), use);
  gBounce = KEY_C * grid(q, 1.0).rgb * use * 0.7;
  return mix(plain, occ * mix(occ, 1.0, 0.35), use); // a little deeper than life, as in a photograph
}

float shadow(vec3 s, float spread) {
  if (uEnds >= 1.0) return 1.0; // a section is lit from in front
  if (uFine < 0.5) return mix(texture(uShadow, s), 1.0, uEnds);
  if (uFine > 1.5) {
    // The further away what throws it, the softer the shadow.
    float first = 0.2 - log(max(textureLod(uBlock, s.xy, 3.0).r, 1e-7)) / 40.0;
    float w = clamp((s.z - first) * 0.085, 0.0006, 4.0 * spread);
    s.z -= 0.45 * w;
    float turn = 6.2832 * noise();
    float sum = 0.0;
    int n = uFine > 1.9 ? 12 : 6;
    for (int i = 0; i < n; i++) {
      float a = float(i) * 2.39996323 + turn;
      sum += texture(uShadow, vec3(s.xy + w * sqrt((float(i) + 0.5) / float(n)) * vec2(cos(a), sin(a)), s.z));
    }
    return mix(sum / float(n), 1.0, uEnds);
  }
  vec4 o = vec4(0.38, 0.92, -0.92, 0.38) * spread;
  return mix(0.25, 0.0, uEnds) * (texture(uShadow, vec3(s.xy + o.xy, s.z)) + texture(uShadow, vec3(s.xy + o.zw, s.z))
               + texture(uShadow, vec3(s.xy - o.xy, s.z)) + texture(uShadow, vec3(s.xy - o.zw, s.z))) + uEnds;
}

/** A soft box as seen in a reflection; blur widens it and keeps its energy. */
float box(vec3 q, vec2 size, float blur) {
  vec2 e = clamp((size + blur - abs(q.xy) / max(q.z, 0.02)) / (blur + min(blur, 0.9 * size.x)), 0.0, 1.0);
  e *= e * (3.0 - 2.0 * e);
  return q.z > 0.02 ? e.x * e.y * size.x * size.y / ((size.x + 0.5 * blur) * (size.y + 0.5 * blur)) : 0.0;
}

/** The studio itself, for reflections. */
vec3 studio(vec3 d, float rough, float key) {
  float b = 0.03 + 1.5 * rough * rough;
  vec3 c = mix(GROUND, SKY, 0.5 + 0.5 * d.y) * 1.3;
  if (uFine < 0.5) {
    float k = max(dot(d, uKey), 0.0);
    k *= k; k *= k;
    return c + KEY_C * key * k * k * 0.8; // one soft highlight, no boxes
  }
  c += KEY_C * 1.9 * key * box(d * uKeyFrame, vec2(0.34, 0.5), b);
  c += FILL_C * 1.4 * box(d * FILL_M, vec2(0.75, 0.45), b);
  c += RIM_C * 1.8 * box(d * RIM_M, vec2(0.13, 0.95), b);
  if (uFine > 1.5 && d.y > 0.05) {
    // Rows of strip lights overhead, as over a car in a studio: metal shows its shape by them.
    vec2 at = d.xz / d.y;
    float x = at.x * 1.4 + 0.5;
    float far = b * 1.4 + 0.02 * dot(at, at);
    float k = abs(fract(x) - 0.5);
    float row = smoothstep(0.10 + far, 0.10 - min(far, 0.09), k) * 0.2 / (0.2 + far);
    c += vec3(0.95, 0.97, 1.0) * 1.5 * mix(row, 0.2, smoothstep(0.25, 0.7, far)) * smoothstep(2.6, 1.8, abs(at.x)) * smoothstep(3.4, 2.2, abs(at.y));
  }
  return c;
}

/** How much of the room a point inside the detector can see. */
float open(vec3 p, vec3 n) {
  float r = length(p.xy);
  float inside = smoothstep(uOuter + 0.05, uOuter - 0.35, r) * smoothstep(6.0, 5.6, abs(p.z));
  vec2 c = vec2(cos(0.5 * uWedge), sin(0.5 * uWedge));
  float see = (0.28 + 0.72 * smoothstep(-0.5, 0.75, dot(n.xy, c))) * mix(0.7, 1.0, smoothstep(0.0, 2.5, r));
  return mix(1.0, see, inside * (1.0 - uEnds));
}

/** The flash of the collision: there at once, gone in half a second. */
float flash() { return uFront < 0.0 ? 0.0 : exp(-uFront * 1.3); }

const vec3 GLOW_C = vec3(1.0, 0.80, 0.58);

/** Light from the event: the beams on their way in, the flash and the wave that leaves it. */
float wave(vec3 p, float d) {
  if (uFront >= 1e8) return 0.0;
  float x = (d - uFront) * 2.6;
  float z = abs(p.z) - abs(uFront); // to the nearer beam
  return exp(-x * x) * 1.5 / (1.0 + 0.35 * d * d)
    + uKick * (flash() * uNear * 2.4 / (0.25 + d * d) + 0.05 * exp(-max(uFront, 0.0) * 0.45) / (0.04 + dot(p.xy, p.xy) + z * z));
}

/** How much of it a surface takes, by the way it faces. */
float facing(vec3 p, vec3 n, float d) { return 0.35 + 0.65 * max(dot(n, -p / max(d, 1e-3)), 0.0); }

/** That and a glow that stays at the collision. */
vec3 eventLight(vec3 p, vec3 n) {
  float d = length(p);
  return GLOW_C * facing(p, n, d) * (0.10 / (0.10 + d * d) + wave(p, d));
}

vec3 shade(vec3 p, vec3 n, vec3 v, vec3 albedo, float rough, float metal, float sh, float occ) {
  if (uPaint > 0.5) return albedo * (1.0 - 0.75 * metal) * 0.42 * facing(p, n, length(p)); // as below, for light that is worth 1
  float nv = max(dot(n, v), 0.02);
  if (uFine > 1.5) {
    // The lamp has a cone: brightest on the collision, and falling off towards the outside.
    vec3 q = p - uKey * dot(p, uKey);
    sh *= 0.35 + 3.0 * exp(-dot(q, q) / 12.0);
  }
  vec3 diffuse = KEY_C * sh * max(dot(n, uKey), 0.0)
               + FILL_C * (uFine > 1.5 ? 1.5 : 1.0) * occ * max(0.25 + 0.75 * dot(n, FILL), 0.0)
               + RIM_C * (uFine > 1.5 ? 1.7 : 1.0) * occ * max(dot(n, RIM), 0.0)
               + mix(GROUND, SKY, 0.5 + 0.5 * n.y) * 2.0 * occ
               + gBounce
               + eventLight(p, n);
  vec3 f0 = mix(vec3(0.045), albedo, metal);
  if (uFine < 0.5) return albedo * (1.0 - 0.75 * metal) * diffuse * 0.42 + f0 * (studio(reflect(-v, n), rough, sh) * occ + 0.42 * gBounce);
  // Karis' fit of the environment BRDF.
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a + r.zw;
  vec3 mirror = gClear < 0.0 ? studio(reflect(-v, n), rough, sh) * mix(occ, 1.0, 0.25)
    : studio(reflect(-v, n), rough, sh / max(gClear, 0.35)) * mix(gClear, 1.0, 0.15) + gBounce * (1.0 - 0.6 * gClear); // not the lamp: what it lights
  return albedo * (1.0 - 0.75 * metal) * diffuse * 0.42 + (f0 * ab.x + ab.y) * mirror;
}

vec3 erf3(vec3 x) { return sign(x) * sqrt(1.0 - exp(-1.2732 * x * x)); }

const mat3 SHAFT = mat3(${SHAFTS.map((b) => b.at.map((x) => x.toFixed(3)).join(', ')).join(', ')});
const vec3 WIDTH = vec3(${SHAFTS.map((b) => b.width.toFixed(3)).join(', ')});
const vec3 POWER = vec3(${SHAFTS.map((b) => b.power.toFixed(3)).join(', ')});

/** Light scattered towards the eye by the shafts between 0 and T, exactly: a
 *  Gaussian beam seen along a line is a Gaussian in t. All three at once. */
float shafts(vec3 o, vec3 d, float T) {
  float dk = dot(d, uKey);
  float A = max(1.0 - dk * dk, 1e-3);
  float od = dot(o, d);
  float ok = dot(o, uKey);
  vec3 sk = uKey * SHAFT;
  vec3 qk = ok - sk;                                 // height above each crossing
  vec3 qd = od - d * SHAFT;
  vec3 qq = dot(o, o) - 2.0 * (o * SHAFT) + vec3(${SHAFTS.map((b) => b.at.reduce((t, x) => t + x * x, 0).toFixed(4)).join(', ')});
  vec3 B = qd - qk * dk;
  vec3 miss = max(qq - qk * qk - B * B / A, 0.0);
  vec3 g = exp(-0.5 * miss / (WIDTH * WIDTH));
  vec3 k = 0.70711 / (WIDTH * sqrt(A));
  vec3 area = WIDTH * (1.2533 / sqrt(A)) * (erf3((A * T + B) * k) - erf3(B * k));
  vec3 along = qk + dk * clamp(-B / A, 0.0, T);
  vec3 ends = clamp((along + 0.9) * 0.476, 0.0, 1.0) * clamp((13.0 - along) * 0.1, 0.0, 1.0);
  return dot(area * g * ends, POWER);
}

/** A small glow hangs at the collision point: ∫ dt / (t² + h²). */
float glow(vec3 eye, vec3 d, float T) {
  float t0 = -dot(eye, d);
  float h = sqrt(max(dot(eye, eye) - t0 * t0, 0.0) + 0.02);
  return (atan((T - t0) / h) + atan(t0 / h)) / h * 0.0022;
}
/** How many times brighter the flash makes it. */
float flashed() { return (6.0 + mix(3.0, 22.0, uPost) * uKick) * flash() * uNear; }

vec3 haze(vec3 eye, vec3 p) {
  if (uHaze <= 0.0 || uFine < 0.5 || uPaint > 0.5) return vec3(0.0);
  vec3 d = p - eye;
  float T = length(d);
  d /= T;
  vec3 c = GLOW_C * glow(eye, d, T) * (1.0 + flashed());
  if (uWedge > 0.1) {
    float s = shafts(eye, d, T);
    // Haze scatters forwards: shafts brighten as you look up into the light.
    float g = max(dot(d, uKey), 0.0);
    c += KEY_C * s * 0.0026 * (0.8 + 1.2 * g * g * g) * smoothstep(0.1, 1.2, uWedge);
  }
  return c * uHaze;
}

/** Filmic curve with the display's encoding built in (Hejl and Burgess-Dawson):
 *  deep blacks, soft highlights, and no power function on any pixel. */
vec3 tone(vec3 c) {
  c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.22) - 0.011, 0.0);
  return (c * (6.2 * c + 0.5)) / (c * (6.2 * c + 1.7) + 0.06);
}

/** Final colour for the screen, or light for the lens pass to develop. */
vec3 expose(vec3 c) { return uPost > 0.5 ? c : tone(c); }

/** Under one step of an 8-bit display: keeps dark gradients from banding. */
// Hides the steps of 8-bit colour, so only the last pass adds it.
float grain() { return (1.0 - uPost) * (noise() - 0.5) / 255.0; }
`;

/** Draws the detector into the key light's shadow map. */
export class Shadow {
  constructor(detector) {
    const material = new ShaderMaterial({
      uniforms: { ...detector.uniforms, uClip: { value: toLight } },
      vertexShader: detector.shadowShader,
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
      side: DoubleSide,
      colorWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const mesh = new Mesh(detector.geometry, material);
    mesh.frustumCulled = false;
    this.scene = new Scene();
    this.scene.add(mesh);
    this.camera = new OrthographicCamera();
    this.first = new Scene();
    const near = new Mesh(detector.geometry, new ShaderMaterial({
      uniforms: material.uniforms,
      vertexShader: detector.shadowShader,
      fragmentShader: 'void main() { gl_FragColor = vec4(exp(-40.0 * (gl_FragCoord.z - 0.2)), 0.0, 0.0, 1.0); }',
      side: DoubleSide,
    }));
    near.frustumCulled = false;
    this.first.add(near);
    this.stale = true;
  }

  prepare(renderer) {
    const back = renderer.getRenderTarget();
    renderer.setRenderTarget(block);
    renderer.compile(this.first, this.camera);
    renderer.setRenderTarget(back);
  }

  /** For a headset: a finer map, and how near to the lamp things are. */
  setRich(on) {
    this.rich = on;
    const size = on ? 2 * SHADOW_SIZE : SHADOW_SIZE;
    if (target.width === size) return;
    target.setSize(size, size);
    aim(on ? HIGH : KEY);
    this.stale = true;
  }

  /** Returns whether there was something to draw. */
  update(renderer) {
    if (!this.stale) return false;
    this.stale = false;
    const xr = renderer.xr.enabled;
    const back = renderer.getRenderTarget();
    renderer.xr.enabled = false;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    if (this.rich) {
      const alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(block);
      renderer.clear();
      renderer.render(this.first, this.camera);
      renderer.setClearAlpha(alpha);
    }
    renderer.setRenderTarget(back);
    renderer.xr.enabled = xr;
    return true;
  }
}
