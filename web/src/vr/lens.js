// A camera for the flat page: depth of field with round bokeh, bloom, vignette
// and film-like tone. Never used in a headset, where the eye does the focusing.
import {
  AddEquation, BufferAttribute, BufferGeometry, Camera, CustomBlending, DepthTexture, HalfFloatType, LinearFilter,
  LinearMipmapLinearFilter, Mesh, OneFactor, Scene, ShaderMaterial, UnsignedIntType, Matrix4, Vector2, Vector4, WebGLRenderTarget,
} from 'three';
import { light, LIGHT } from './light.js';

const VERT = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (uniforms, fragmentShader) => new ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false });

/** The sharp picture and the blurred one put together, as `c`. */
const MIX = /* glsl */ `
  // Fill between the disc's samples, so small bright things blur to discs
  // and not to crumbs.
  vec4 soft = texture2D(uSoft, vUv) * 0.2;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7854;
    soft += texture2D(uSoft, vUv + vec2(cos(a), sin(a)) * uPx * (i % 2 == 0 ? 1.9 : 1.1)) * 0.1;
  }
  vec3 c = mix(texture2D(uMap, vUv).rgb, soft.rgb, smoothstep(0.15, 1.3, soft.a));
`;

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
uniform vec4 uProj; // the entries of the projection that make the depth
uniform float uFar, uFocus, uAperture, uMax;
float dist(vec2 uv) { float z = texture2D(uDepth, uv).x * 2.0 - 1.0; return (uProj.z - z * uProj.w) / (uProj.x - z * uProj.y); }
float coc(vec2 uv) {
  float z = dist(uv);
  float c = uAperture * (z - uFocus) / z;
  // A deep zone of true sharpness: the subject is a detector, not a portrait.
  return clamp(sign(c) * max(abs(c) - 0.9, 0.0), -uMax, uMax);
}`;
    this.cam = { uDepth: tex(this.sharp.depthTexture), uProj: { value: new Vector4() }, uFar: { value: 120 }, uFocus: { value: 15 }, uAperture: { value: 0 }, uMax: { value: 14 } };
    this.px = { value: new Vector2() };
    this.down = pass({ ...this.cam, uPx: this.px, uMap: tex(this.sharp.texture) }, `
uniform sampler2D uMap; uniform vec2 uPx; varying vec2 vUv; ${COC}
void main() { vec2 h = uPx * 0.5;
  vec3 c = min(texture2D(uMap, vUv + h).rgb, 12.0) + min(texture2D(uMap, vUv - h).rgb, 12.0)
         + min(texture2D(uMap, vUv + vec2(h.x, -h.y)).rgb, 12.0) + min(texture2D(uMap, vUv + vec2(-h.x, h.y)).rgb, 12.0);
  gl_FragColor = vec4(c * 0.25, coc(vUv)); }`);
    this.bokeh = pass({ uMap: tex(this.near.texture), uPx: this.px, uMax: this.cam.uMax, uTaps: { value: 56 } }, `
uniform sampler2D uMap; uniform vec2 uPx; uniform float uMax; uniform int uTaps; varying vec2 vUv;
void main() {
  // Golden-angle disc. A sample counts where its own blur reaches this pixel,
  // so sharp edges in focus never bleed into what is behind them.
  vec4 c = texture2D(uMap, vUv);
  vec3 sum = c.rgb;
  float n = 1.0;
  float reach = abs(c.a);
  for (int i = 1; i < uTaps; i++) {
    float r = sqrt(float(i) / float(uTaps)) * uMax;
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
void main() {${MIX}
  c += texture2D(uGlow, vUv).rgb * 0.35;
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 1.5), 1.0);
  c *= 1.0 - 0.55 * smoothstep(0.12, 0.95, dot(q, q));
  gl_FragColor = vec4(tone(c), 1.0);
  gl_FragColor.rgb += grain();
}`);
    // For stills. It is here so that it is compiled before the first one is taken.
    this.add = pass({ uMap: tex(this.sharp.texture), uSoft: tex(this.soft.texture), uPx: this.px, uShare: { value: 1 } }, `
uniform sampler2D uMap, uSoft; uniform vec2 uPx; uniform float uShare; varying vec2 vUv;
void main() {${MIX}
  gl_FragColor = vec4(min(c, 12.0) * uShare, uShare); }`);
    Object.assign(this.add, { transparent: true, blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor });
    // How far away the nearest thing under a fingertip is, as a colour.
    this.spot = new WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.probe = pass({ ...this.cam, uAt: { value: new Vector2() }, uTip: { value: new Vector2() } }, `
uniform vec2 uAt, uTip; ${COC}
void main() {
  float z = uFar;
  for (int x = -4; x <= 4; x++) for (int y = -4; y <= 4; y++) {
    vec2 d = vec2(x, y) / 4.0;
    if (dot(d, d) <= 1.0) z = min(z, dist(uAt + d * uTip));
  }
  // On one slanted surface the middle counts; only something in front of it, like
  // a track, is taken from the side.
  float m = dist(uAt);
  if (m - z < 0.05 * m) z = m;
  vec3 v = fract(clamp(z / uFar, 0.0, 0.999999) * vec3(1.0, 255.0, 65025.0));
  gl_FragColor = vec4(v - v.yzz * vec3(1.0 / 255.0, 1.0 / 255.0, 0.0), 1.0);
}`);
    // How much of the detector and the machine is sharp: the floor and the room do not count.
    this.seen = new WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.survey = pass({ ...this.cam, uWorld: { value: new Matrix4() }, uSpan: { value: new Vector4() }, uPlace: { value: new Vector2() } }, `
uniform mat4 uWorld; uniform vec4 uSpan; uniform vec2 uPlace; ${COC}
void main() {
  float n = 0.0;
  for (int x = 0; x < 32; x++) for (int y = 0; y < 32; y++) {
    vec2 uv = (vec2(x, y) + 0.5) / 32.0;
    float d = dist(uv);
    vec2 at = ((uv * 2.0 - 1.0) * (uProj.y * -d + uProj.w) + uSpan.zw * d - uPlace) / uSpan.xy;
    vec3 p = (uWorld * vec4(at, -d, 1.0)).xyz;
    if (length(p.xy) < 5.95 && abs(p.z) < 40.0 && coc(uv) == 0.0) n += 1.0;
  }
  n /= 1024.0;
  gl_FragColor = vec4(floor(n * 255.0) / 255.0, fract(n * 255.0), 0.0, 1.0);
}`);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new Mesh(g, this.down);
    this.quad.frustumCulled = false;
    this.scene = new Scene();
    this.scene.add(this.quad);
    this.camera = new Camera();
  }

  /** Compile what the screen itself does not use. */
  prepare(renderer) {
    for (const m of [this.add, this.survey]) { this.quad.material = m; renderer.compile(this.scene, this.camera); }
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
    const far = this.cam.uFar.value;
    const c = await this.read(renderer, this.spot);
    const z = (c[0] / 255 + c[1] / 65025 + c[2] / 16581375) * far;
    return z > far * 0.99 ? Infinity : z;
  }

  /** One pixel, without waiting for the graphics card. */
  read(renderer, target) {
    const gl = renderer.getContext();
    const pixel = renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1, new Uint8Array(4));
    // three.js leaves its buffer bound meanwhile, and no other pixels could be read, as for a picture.
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return pixel;
  }

  /** The share of the view, 0..1, in which the detector is sharp. */
  async sharpness(renderer, camera) {
    const { uWorld, uSpan } = this.survey.uniforms;
    uWorld.value.copy(camera.matrixWorld);
    const m = camera.projectionMatrix.elements;
    uSpan.value.set(m[0], m[5], m[8], m[9]);
    this.survey.uniforms.uPlace.value.set(m[12], m[13]);
    this.quad.material = this.survey;
    renderer.setRenderTarget(this.seen);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(null);
    const c = await this.read(renderer, this.seen);
    return (c[0] + c[1] / 255) / 255;
  }

  /** From the camera to the depth of each pixel. */
  aim(camera) {
    const m = camera.projectionMatrix.elements;
    this.cam.uProj.value.set(m[10], m[11], m[14], m[15]);
    this.cam.uFar.value = camera.far;
  }

  /** One material over the whole of a picture. */
  pass(renderer, material, to) {
    this.quad.material = material;
    renderer.setRenderTarget(to);
    renderer.render(this.scene, this.camera);
  }

  /** `open`: how wide the aperture is, 1 for the full effect. `plate`: copies what stands still (plate.js). */
  render(renderer, scene, camera, focus, open = 1, plate = null) {
    const { cam } = this;
    this.aim(camera);
    cam.uFocus.value = focus;
    cam.uAperture.value = this.height * 0.014 * open;
    cam.uMax.value = this.height * 0.010;
    light.uPost.value = 1;
    if (plate) plate.draw(renderer, camera, this);
    else { renderer.setRenderTarget(this.sharp); renderer.render(scene, camera); }
    light.uPost.value = 0;
    for (const [material, to] of [[this.down, this.near], [this.bokeh, this.soft], [this.blurX, this.glowA], [this.blurY, this.glowB], [this.print, null]]) this.pass(renderer, material, to);
  }
}

/**
 * The same camera with time to spare, for a picture that is kept: the average of
 * many views from across the opening of the lens, each shifted by part of a pixel.
 * What is out of focus blurs as in a real lens, around the edges in front of it too.
 */
export class Still extends Lens {
  constructor(width, height, viewHeight) {
    super();
    this.sharp.samples = 0; // the average smooths the edges
    this.bokeh.uniforms.uTaps.value = 16; // and so little is left to blur in each view
    const half = { type: HalfFloatType, depthBuffer: false };
    this.sum = new WebGLRenderTarget(width, height, half);
    this.wide = new WebGLRenderTarget(width >> 1, height >> 1, { ...half, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter });
    this.setSize(width, height);
    // The glow is as wide as on the screen, not as many pixels wide.
    const gh = Math.max(1, viewHeight >> 3);
    const gw = Math.max(1, Math.round((gh * width) / height));
    this.glowA.setSize(gw, gh);
    this.glowB.setSize(gw, gh);
    this.blurX.uniforms.uPx.value.set(1 / gw, 1 / gh);
    this.blurY.uniforms.uPx.value.set(1 / gw, 1 / gh);
    this.blurX.uniforms.uMap.value = this.wide.texture;
  }

  /** Add view `i` of `n`. `shot.aim(x, y, dx, dy)`: point the camera from (x, y) on the
   *  opening, of radius 1, and move the picture by a part of a pixel. */
  view({ renderer, scene, camera, open, aim }, i, n) {
    // Between the views is a gap, and each view's own blur is just wide enough to fill it.
    const gap = Math.min(1, 1.5 / Math.sqrt(n));
    const r = Math.sqrt((i + 0.5) / n) * (1 - gap / 2);
    const a = i * 2.39996323;
    // Multiples of √2 and √3 cover the pixel evenly, whatever the number of views.
    aim(r * Math.cos(a), r * Math.sin(a), ((0.5 + i * Math.SQRT2) % 1) - 0.5, ((0.5 + i * Math.sqrt(3)) % 1) - 0.5);
    this.cam.uAperture.value = this.height * 0.014 * open * gap;
    this.cam.uMax.value = Math.max(1, Math.min(this.height * 0.010, this.cam.uAperture.value));
    light.uPost.value = 1;
    renderer.setRenderTarget(this.sharp);
    renderer.render(scene, camera);
    light.uPost.value = 0;
    this.pass(renderer, this.down, this.near);
    this.pass(renderer, this.bokeh, this.soft);
    this.add.uniforms.uShare.value = 1 / n;
    renderer.autoClear = false;
    this.pass(renderer, this.add, this.sum);
    renderer.autoClear = true;
  }

  /** Where the camera stands and what is in focus. */
  frame({ camera, focus }) {
    this.aim(camera);
    this.cam.uFocus.value = focus;
  }

  /** How long one view takes, in ms. */
  time(shot) {
    const { renderer } = shot;
    this.frame(shot);
    let ms;
    for (let i = 0; i < 2; i++) { // the first one also sets things up
      const from = performance.now();
      this.view(shot, 0, 8);
      this.pass(renderer, this.probe, this.spot);
      // Reading a pixel waits until the graphics card is done.
      renderer.readRenderTargetPixels(this.spot, 0, 0, 1, 1, new Uint8Array(4));
      ms = performance.now() - from;
    }
    return ms;
  }

  expose(shot, n, out) {
    const { renderer } = shot;
    renderer.setRenderTarget(this.sum);
    renderer.clear();
    for (let i = 0; i < n; i++) this.view(shot, i, n);

    this.down.uniforms.uMap.value = this.sum.texture;
    this.print.uniforms.uMap.value = this.sum.texture;
    this.pass(renderer, this.down, this.wide);
    this.pass(renderer, this.blurX, this.glowA);
    this.pass(renderer, this.blurY, this.glowB);
    renderer.setRenderTarget(this.soft); // blurred already
    renderer.clear();
    this.pass(renderer, this.print, out);
  }

  dispose() {
    this.sharp.depthTexture.dispose();
    for (const t of [this.sharp, this.near, this.soft, this.glowA, this.glowB, this.spot, this.seen, this.sum, this.wide]) t.dispose();
    for (const m of [this.down, this.bokeh, this.blurX, this.blurY, this.print, this.probe, this.survey, this.add]) m.dispose();
    this.quad.geometry.dispose();
  }
}
