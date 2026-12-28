// A camera for the flat page: depth of field with round bokeh, bloom, vignette
// and film-like tone. Never used in a headset, where the eye does the focusing.
import {
  BufferAttribute, BufferGeometry, Camera, DepthTexture, HalfFloatType, Mesh, Scene, ShaderMaterial,
  UnsignedIntType, Vector2, WebGLRenderTarget,
} from 'three';
import { light, LIGHT } from './light.js';

const VERT = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms, fragmentShader) => new ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false });

export class Lens {
  constructor() {
    const half = { type: HalfFloatType, depthBuffer: false };
    this.sharp = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 });
    this.sharp.depthTexture = new DepthTexture(4, 4, UnsignedIntType);
    this.near = new WebGLRenderTarget(4, 4, half);
    this.soft = new WebGLRenderTarget(4, 4, half);
    this.glowA = new WebGLRenderTarget(4, 4, half);
    this.glowB = new WebGLRenderTarget(4, 4, half);

    const tex = (t) => ({ value: t });
    // Circle of confusion in half-resolution pixels, signed: behind focus > 0.
    const COC = /* glsl */ `
uniform highp sampler2D uDepth;
uniform vec2 uRange;
uniform float uFocus, uAperture, uMax;
float dist(vec2 uv) { float z = texture2D(uDepth, uv).x; return uRange.x * uRange.y / (uRange.y - z * (uRange.y - uRange.x)); }
float coc(vec2 uv) {
  float z = dist(uv);
  float c = uAperture * (z - uFocus) / z;
  // A deep zone of true sharpness: the subject is a detector, not a portrait.
  return clamp(sign(c) * max(abs(c) - 0.9, 0.0), -uMax, uMax);
}`;
    this.cam = { uDepth: tex(this.sharp.depthTexture), uRange: { value: new Vector2() }, uFocus: { value: 15 }, uAperture: { value: 0 }, uMax: { value: 14 } };
    this.px = { value: new Vector2() };
    this.down = pass({ ...this.cam, uPx: this.px, uMap: tex(this.sharp.texture) }, `
uniform sampler2D uMap; uniform vec2 uPx; varying vec2 vUv; ${COC}
void main() { vec2 h = uPx * 0.5;
  vec3 c = min(texture2D(uMap, vUv + h).rgb, 12.0) + min(texture2D(uMap, vUv - h).rgb, 12.0)
         + min(texture2D(uMap, vUv + vec2(h.x, -h.y)).rgb, 12.0) + min(texture2D(uMap, vUv + vec2(-h.x, h.y)).rgb, 12.0);
  gl_FragColor = vec4(c * 0.25, coc(vUv)); }`);
    this.bokeh = pass({ uMap: tex(this.near.texture), uPx: this.px, uMax: this.cam.uMax }, `
uniform sampler2D uMap; uniform vec2 uPx; uniform float uMax; varying vec2 vUv;
void main() {
  // Golden-angle disc. A sample counts where its own blur reaches this pixel,
  // so sharp edges in focus never bleed into what is behind them.
  vec4 c = texture2D(uMap, vUv);
  vec3 sum = c.rgb;
  float n = 1.0;
  float reach = abs(c.a);
  for (int i = 1; i < 56; i++) {
    float r = sqrt(float(i) / 56.0) * uMax;
    float a = float(i) * 2.39996323;
    vec4 s = texture2D(uMap, vUv + r * vec2(cos(a), sin(a)) * uPx);
    float size = s.a > c.a ? min(abs(s.a), abs(c.a)) : abs(s.a);
    float w = smoothstep(r - 1.0, r + 1.0, size);
    sum += s.rgb * w;
    n += w;
    reach = max(reach, abs(s.a) * step(s.a, 0.0) * w);
  }
  gl_FragColor = vec4(sum / n, reach);
}`);
    const blur = (map, dir) => pass({ uMap: tex(map), uPx: { value: new Vector2() }, uDir: { value: dir }, uCut: { value: 0 } }, `
uniform sampler2D uMap; uniform vec2 uPx, uDir; uniform float uCut; varying vec2 vUv;
void main() {
  vec3 sum = vec3(0.0); float n = 0.0;
  for (int i = -8; i <= 8; i++) {
    float w = exp(-float(i * i) / 24.0);
    vec3 c = texture2D(uMap, vUv + float(i) * uDir * uPx).rgb;
    float l = max(c.r, max(c.g, c.b));
    sum += w * c * smoothstep(uCut, uCut + 1.2, l + 1e-3); n += w;
  }
  gl_FragColor = vec4(sum / n, 1.0);
}`);
    this.blurX = blur(this.near.texture, new Vector2(1, 0));
    this.blurX.uniforms.uCut.value = 0.75;
    this.blurY = blur(this.glowA.texture, new Vector2(0, 1));
    this.blurY.uniforms.uCut.value = -2;
    this.print = pass({ ...light, uMap: tex(this.sharp.texture), uSoft: tex(this.soft.texture), uGlow: tex(this.glowB.texture), uPx: this.px, uAspect: { value: 1 } }, `
${LIGHT}
uniform sampler2D uMap, uSoft, uGlow; uniform vec2 uPx; uniform float uAspect; varying vec2 vUv;
void main() {
  // Fill between the disc's samples, so small bright things blur to discs
  // and not to crumbs.
  vec4 soft = texture2D(uSoft, vUv) * 0.2;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854;
    soft += texture2D(uSoft, vUv + vec2(cos(a), sin(a)) * uPx * (i % 2 == 0 ? 1.9 : 1.1)) * 0.1;
  }
  vec3 c = mix(texture2D(uMap, vUv).rgb, soft.rgb, smoothstep(0.15, 1.3, soft.a));
  c += texture2D(uGlow, vUv).rgb * 0.35;
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 1.5), 1.0);
  c *= 1.0 - 0.55 * smoothstep(0.12, 0.95, dot(q, q));
  gl_FragColor = vec4(tone(c), 1.0);
  gl_FragColor.rgb += grain();
}`);
    // How far away the nearest thing under a fingertip is, as a colour.
    this.spot = new WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.probe = pass({ ...this.cam, uAt: { value: new Vector2() }, uTip: { value: new Vector2() } }, `
uniform vec2 uAt, uTip; ${COC}
void main() {
  float z = uRange.y;
  for (int x = -4; x <= 4; x++) for (int y = -4; y <= 4; y++) {
    vec2 d = vec2(x, y) / 4.0;
    if (dot(d, d) <= 1.0) z = min(z, dist(uAt + d * uTip));
  }
  // On one slanted surface the middle counts; only something in front of it, like
  // a track, is taken from the side.
  float m = dist(uAt);
  if (m - z < 0.05 * m) z = m;
  vec3 v = fract(min(z / uRange.y, 0.999999) * vec3(1.0, 255.0, 65025.0));
  gl_FragColor = vec4(v - v.yzz * vec3(1.0 / 255.0, 1.0 / 255.0, 0.0), 1.0);
}`);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new Mesh(g, this.down);
    this.quad.frustumCulled = false;
    this.scene = new Scene();
    this.scene.add(this.quad);
    this.camera = new Camera();
  }

  setSize(w, h) {
    this.sharp.setSize(w, h);
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    this.near.setSize(hw, hh);
    this.soft.setSize(hw, hh);
    const gw = Math.max(1, w >> 3);
    const gh = Math.max(1, h >> 3);
    this.glowA.setSize(gw, gh);
    this.glowB.setSize(gw, gh);
    this.px.value.set(1 / hw, 1 / hh);
    this.blurX.uniforms.uPx.value.set(1 / gw, 1 / gh);
    this.blurY.uniforms.uPx.value.set(1 / gw, 1 / gh);
    this.print.uniforms.uAspect.value = w / h;
    this.height = h;
  }

  /** Distance along the view (m) to what the last picture shows at (x, y), given
   *  in 0..1 from the bottom left, or Infinity. `tip`: radius of the finger, in heights. */
  async distance(renderer, x, y, tip) {
    const { uAt, uTip } = this.probe.uniforms;
    uAt.value.set(x, y);
    uTip.value.set(tip / this.print.uniforms.uAspect.value, tip);
    this.quad.material = this.probe;
    renderer.setRenderTarget(this.spot);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    const far = this.cam.uRange.value.y;
    const c = await renderer.readRenderTargetPixelsAsync(this.spot, 0, 0, 1, 1, new Uint8Array(4));
    const z = (c[0] / 255 + c[1] / 65025 + c[2] / 16581375) * far;
    return z > far * 0.99 ? Infinity : z;
  }

  /** `open`: how wide the aperture is, 1 for the full effect. */
  render(renderer, scene, camera, focus, open = 1) {
    const { cam } = this;
    cam.uRange.value.set(camera.near, camera.far);
    cam.uFocus.value = focus;
    cam.uAperture.value = this.height * 0.014 * open;
    cam.uMax.value = this.height * 0.010;
    light.uPost.value = 1;
    renderer.setRenderTarget(this.sharp);
    renderer.render(scene, camera);
    light.uPost.value = 0;
    for (const [material, to] of [[this.down, this.near], [this.bokeh, this.soft], [this.blurX, this.glowA], [this.blurY, this.glowB], [this.print, null]]) {
      this.quad.material = material;
      renderer.setRenderTarget(to);
      renderer.render(this.scene, this.camera);
    }
  }
}
