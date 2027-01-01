// The detector, the floor and the machine take most of the time that a frame has, and look the
// same in every frame as long as the camera stands still. So on the flat page they are drawn once,
// together with how far away each point is, and after that only copied: what moves, like the tracks,
// the background and the beams, is drawn over the copy as if they were still there.
//
// A collision lights them up, about once a second in a physics run. That would spoil the copy each
// time, so there is a second one with what a surface makes of light from the collision: its paint,
// and how it faces. From this, the distance and the time the flash is added to any pixel, by the same
// formula as in light.js.
import {
  AlwaysDepth, BufferAttribute, BufferGeometry, DepthTexture, HalfFloatType, Matrix4, Mesh, NearestFilter,
  ShaderMaterial, UnsignedIntType, Vector3, WebGLRenderTarget,
} from 'three';
import { light, LIGHT } from './light.js';

const STILL = 1; // the layer of what stays the same, beside its usual one
const QUIET = 0.12; // s without a change before it is worth a copy
const SLACK = 0.1; // pixels that the camera may move meanwhile
const LIVE = ['uFront', 'uKick', 'uNear', 'uPost', 'uPaint', 'uTime']; // of the light: what the copy does not depend on

const VERT = 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** All numbers in a uniform's value. */
function* numbers(v) {
  if (typeof v === 'number') yield v;
  else if (typeof v === 'boolean') yield v ? 1 : 0;
  else if (v?.elements) yield* v.elements;
  else if (ArrayBuffer.isView(v) || Array.isArray(v)) yield* v;
  else if (v?.isVector2 || v?.isVector3 || v?.isVector4 || v?.isColor) yield* v.toArray();
}

export class Plate {
  rested = 0; // s for which nothing of it has changed
  using = false; // whether the last frame was drawn over a copy
  made = 0; // how many there have been

  /** `parts`: what is worth it. `world`: the group that the detector is in. */
  constructor(scene, world, parts) {
    Object.assign(this, { scene, world, parts });
    for (const p of parts) p.layers.enable(STILL);
    const own = new Set(LIVE.map((k) => light[k]));
    this.uniforms = [...new Set(parts.flatMap((p) => Object.values(p.material.uniforms)))].filter((u) => !own.has(u) && !u.value?.isTexture);
    this.now = [];
    this.since = []; // as it was when it last changed
    const depth = new DepthTexture(4, 4, UnsignedIntType);
    this.picture = new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: depth });
    this.paint = new WebGLRenderTarget(4, 4, { depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });

    const full = { vertexShader: VERT, depthFunc: AlwaysDepth };
    this.keep = new ShaderMaterial({ ...full, uniforms: { uMap: { value: null }, uDepth: { value: null } }, fragmentShader: `
uniform sampler2D uMap; uniform highp sampler2D uDepth; varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(uMap, vUv).rgb, 1.0); gl_FragDepth = texture2D(uDepth, vUv).x; }` });
    // Eight bits are enough for paint, with more of them for the dark.
    this.keepPaint = new ShaderMaterial({ ...full, depthTest: false, depthWrite: false, uniforms: this.keep.uniforms, fragmentShader: `
uniform sampler2D uMap; varying vec2 vUv;
void main() { gl_FragColor = vec4(sqrt(clamp(texture2D(uMap, vUv).rgb, 0.0, 1.0)), 1.0); }` });

    // The copy is part of the scene, the first thing drawn, so that all of a frame is one pass.
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.back = new Mesh(g, new ShaderMaterial({ ...full,
      uniforms: { ...light, uMap: { value: this.picture.texture }, uDepth: { value: depth }, uPaintMap: { value: this.paint.texture }, uBack: { value: new Matrix4() }, uEye: { value: new Vector3() } },
      fragmentShader: `
${LIGHT}
uniform sampler2D uMap, uPaintMap;
uniform highp sampler2D uDepth;
uniform highp mat4 uBack; // from the screen to the detector
uniform vec3 uEye;
varying vec2 vUv;
void main() {
  highp float z = texture2D(uDepth, vUv).x;
  vec3 c = texture2D(uMap, vUv).rgb;
  if (uFront < 1e8) {
    highp vec4 at = uBack * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0);
    vec3 p = at.xyz / at.w;
    vec3 paint = texture2D(uPaintMap, vUv).rgb;
    c += paint * paint * GLOW_C * wave(p, length(p));
    if (uHaze > 0.0 && uFine > 0.5) {
      vec3 d = p - uEye;
      float T = length(d);
      c += GLOW_C * glow(uEye, d / T, T) * flashed() * uHaze;
    }
  }
  gl_FragColor = vec4(c, 1.0);
  gl_FragDepth = z;
}` }));
    this.back.frustumCulled = false;
    this.back.renderOrder = -10;
    this.back.visible = false;
    scene.add(this.back);
    this.held = null; // what the copy shows, as numbers
  }

  setSize(w, h) {
    this.held = null;
    this.size = [w, h];
  }

  /** Once a frame, before it is drawn: has anything changed? `reach`: m to what the camera looks at. */
  look(camera, reach, dt) {
    const { now } = this;
    now.length = 0;
    camera.updateMatrixWorld();
    now.push(...camera.matrixWorld.elements, ...camera.projectionMatrix.elements);
    this.view = now.length;
    now.push(...this.world.matrix.elements);
    for (const p of this.parts) now.push(p.visible ? 1 : 0, p.parent.visible ? 1 : 0, p.position.y);
    for (const u of this.uniforms) for (const x of numbers(u.value)) now.push(x);
    // Radians to a pixel, about, and metres.
    this.turn = (SLACK * 2) / (camera.projectionMatrix.elements[5] * innerHeight * Math.min(devicePixelRatio, 2));
    this.shift = this.turn * reach;
    // Not beside the last frame: a slow drift would go unnoticed.
    if (this.same(this.since)) this.rested += dt; else { this.rested = 0; this.since = [...now]; }
  }

  /** Is this what `other` shows, to a tenth of a pixel? */
  same(other) {
    const { now, view, turn, shift } = this;
    if (other?.length !== now.length) return false;
    for (let i = 0; i < now.length; i++) {
      if (now[i] === other[i]) continue;
      if (i >= view) return false;
      const slack = i < 12 ? turn : i < 16 ? shift : 1e-6 * Math.max(1, Math.abs(now[i]));
      if (!(Math.abs(now[i] - other[i]) < slack)) return false;
    }
    return true;
  }

  /** Draw the scene into `lens.sharp`, over a copy if there is one or if it is time for one. */
  draw(renderer, camera, lens) {
    const { scene, back } = this;
    this.using = !!this.held && this.same(this.held);
    if (!this.using) {
      this.held = null;
      if (this.rested >= QUIET) { this.make(renderer, camera, lens); this.using = true; }
    }
    if (this.using) {
      const { uBack, uEye } = back.material.uniforms;
      uBack.value.copy(this.world.matrix).invert();
      uEye.value.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(uBack.value);
      uBack.value.multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
    }
    const shown = this.parts.map((p) => p.visible);
    const { background } = scene;
    if (this.using) {
      for (const p of this.parts) p.visible = false;
      scene.background = null;
      back.visible = true;
    }
    try {
      renderer.setRenderTarget(lens.sharp);
      renderer.render(scene, camera);
    } finally {
      this.parts.forEach((p, i) => { p.visible = shown[i]; });
      scene.background = background;
      back.visible = false;
    }
  }

  make(renderer, camera, lens) {
    const [w, h] = this.size;
    this.picture.setSize(w, h);
    this.paint.setSize(w, h);
    const { mask } = camera.layers;
    const front = light.uFront.value;
    light.uFront.value = 1e9; // as if nothing had happened
    this.keep.uniforms.uMap.value = lens.sharp.texture;
    this.keep.uniforms.uDepth.value = lens.sharp.depthTexture;
    try {
      for (const [paint, material, to] of [[0, this.keep, this.picture], [1, this.keepPaint, this.paint]]) {
        light.uPaint.value = paint;
        camera.layers.set(STILL);
        renderer.setRenderTarget(lens.sharp);
        renderer.render(this.scene, camera);
        camera.layers.mask = mask;
        lens.pass(renderer, material, to);
      }
    } finally {
      light.uPaint.value = 0;
      light.uFront.value = front;
    }
    this.held = [...this.now];
    this.made++;
  }
}
